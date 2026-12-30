// Phone contact, notifications, integrations and execution. Reads go through row-level security.
import { supabase } from "./supabase";
import { invokeBoardroom, rows, rpc } from "./boardroom";

function client() {
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
}

export type Contact = {
  phone: string; calls_enabled: boolean; call_for_approvals: boolean; call_min_severity: "warning" | "critical" | "never";
  quiet_start: number; quiet_end: number; max_calls_per_day: number; locked_until: string | null;
};
export type CoreCall = { id: string; reason: string; direction: string; status: string; outcome: string; error: string; created_at: string };
export type Capabilities = { phone: boolean; phone_missing: string[]; push_public_key: string | null; github: boolean; status_endpoints: string[]; email?: boolean; calendar?: boolean; log_projects?: string[] };
export type Deployment = { subsidiary_id: string; commit_sha: string; state: string; failing: string[]; url: string; checked_at: string };
export type Report = { subsidiary_id: string; reported_at: string; metrics: { key: string; label: string; value: number; unit: string }[] };
export type ActionRow = { id: string; task_ref: string; description: string; status: string; authority_level: number };
export type Execution = { action_item_id: string; status: string; result_url: string; error: string };

const CONTACT = "phone, calls_enabled, call_for_approvals, call_min_severity, quiet_start, quiet_end, max_calls_per_day, locked_until";
export async function getContact(pid: string): Promise<Contact | null> {
  const { data, error } = await client().from("core_contacts").select(CONTACT).eq("portfolio_id", pid).maybeSingle();
  if (error) throw error;
  return data as Contact | null;
}
export const saveContact = (pid: string, c: Omit<Contact, "locked_until">, pin: string) => rpc<null>("rigel_save_contact", {
  p_portfolio_id: pid, p_phone: c.phone, p_pin: pin || null, p_calls_enabled: c.calls_enabled, p_call_for_approvals: c.call_for_approvals,
  p_call_min_severity: c.call_min_severity, p_quiet_start: c.quiet_start, p_quiet_end: c.quiet_end, p_max_calls_per_day: c.max_calls_per_day,
});
export async function removeContact(pid: string) {
  const { error } = await client().from("core_contacts").delete().eq("portfolio_id", pid);
  if (error) throw error;
}
export const listCalls = (pid: string) =>
  rows<CoreCall>(client().from("core_calls").select("id, reason, direction, status, outcome, error, created_at").eq("portfolio_id", pid).order("created_at", { ascending: false }).limit(10));

export const callMe = (pid: string) => invokeBoardroom({ action: "core_call_me", portfolio_id: pid });
export const refreshIntegrations = (pid: string) => invokeBoardroom({ action: "core_refresh", portfolio_id: pid });
export const createIssue = (pid: string, actionItemId: string) => invokeBoardroom({ action: "core_create_issue", portfolio_id: pid, action_item_id: actionItemId });
export async function getCapabilities(pid: string): Promise<Capabilities | null> {
  const r = await invokeBoardroom({ action: "core_capabilities", portfolio_id: pid });
  return r.ok && "phone" in r.data ? (r.data as unknown as Capabilities) : null;
}

export const listDeployments = (pid: string) => rows<Deployment>(client().from("core_deployments").select("*").eq("portfolio_id", pid));
export const listReports = (pid: string) => rows<Report>(client().from("core_subsidiary_reports").select("subsidiary_id, reported_at, metrics").eq("portfolio_id", pid));
export const listExecutableActions = (pid: string) =>
  rows<ActionRow>(client().from("action_items").select("id, task_ref, description, status, authority_level").eq("portfolio_id", pid)
    .in("status", ["assigned", "accepted", "in_progress"]).order("created_at", { ascending: false }).limit(20));
export const listExecutions = (pid: string) => rows<Execution>(client().from("core_executions").select("action_item_id, status, result_url, error").eq("portfolio_id", pid));

const keyBytes = (base64url: string) =>
  Uint8Array.from(atob(base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=")), (c) => c.charCodeAt(0));

export const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** Asks the browser for permission and registers this device for notifications. */
export async function enablePush(publicKey: string): Promise<void> {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications were not allowed for this site.");
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const sub = (await registration.pushManager.getSubscription())
    ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  const json = sub.toJSON();
  const { error } = await client().from("push_subscriptions").insert({ endpoint: json.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth });
  if (error && error.code !== "23505") throw error;
}

export type Email = { id: string; to_address: string; subject: string; body: string; status: string; error: string; created_at: string };
export const listEmails = (pid: string) =>
  rows<Email>(client().from("core_emails").select("id, to_address, subject, body, status, error, created_at").eq("portfolio_id", pid).neq("status", "discarded").order("created_at", { ascending: false }).limit(10));
export async function draftEmail(pid: string, to: string, subject: string, body: string) {
  const { error } = await client().from("core_emails").insert({ portfolio_id: pid, to_address: to, subject, body });
  if (error) throw error;
}
export const sendDraft = (pid: string, emailId: string) => invokeBoardroom({ action: "core_send_email", portfolio_id: pid, email_id: emailId });
export const discardDraft = (pid: string, emailId: string) => invokeBoardroom({ action: "core_discard_email", portfolio_id: pid, email_id: emailId });
export async function getEmailAlerts(pid: string): Promise<boolean> {
  const { data, error } = await client().from("core_email_prefs").select("enabled").eq("portfolio_id", pid).maybeSingle();
  if (error) throw error;
  return Boolean((data as { enabled?: boolean } | null)?.enabled);
}
export async function setEmailAlerts(pid: string, enabled: boolean) {
  const { error } = await client().from("core_email_prefs").upsert({ portfolio_id: pid, enabled }, { onConflict: "portfolio_id,user_id" });
  if (error) throw error;
}
export type CalendarEvent = { title: string; starts_at: string; all_day: boolean };
export const listCalendar = (pid: string) =>
  rows<CalendarEvent>(client().from("core_calendar_events").select("title, starts_at, all_day").eq("portfolio_id", pid).gt("ends_at", new Date().toISOString()).order("starts_at").limit(10));
