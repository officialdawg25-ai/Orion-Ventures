// RIGEL actions and the parts of the scheduled cycle that reach outside Orion.
//
//   { action: "core_call_me", portfolio_id }                    → owner/admin: ring my phone now
//   { action: "core_refresh", portfolio_id }                    → owner/admin: fetch build states and subsidiary reports
//   { action: "core_create_issue", portfolio_id, action_item_id } → owner/admin: open a GitHub issue for an approved action
//   { action: "core_capabilities", portfolio_id }               → member: which outside services are configured

import type { SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";
import { createIssue, deploymentState, fetchStatus } from "../_shared/rigel/connectors.ts";
import { logErrors, sendEmail } from "../_shared/rigel/outside.ts";
import { placeCall, twilioConfig } from "../_shared/rigel/phone.ts";
import { probeAllowed } from "../_shared/core/probe.ts";
import { appOrigin, env } from "../_shared/rigel/settings.ts";
import { trusted } from "../_shared/rigel/trust.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Result = { status: number; body: Record<string, unknown> };
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): Result => ({ status, body: { error, ...extra } });
const githubBase = () => env("GITHUB_API_BASE") ?? "https://api.github.com";
/** Test-only: lets the end-to-end run use a local stand-in for a subsidiary. Never set it in production. */
const insecureStatus = () => env("RIGEL_ALLOW_INSECURE_STATUS_URLS") === "true";

type Sub = { id: string; code: string; name: string; repository: string | null };
const subsidiaries = async (admin: SupabaseClient, pid: string) =>
  ((await admin.from("group_subsidiaries").select("id, code, name, repository").eq("portfolio_id", pid)).data ?? []) as Sub[];

const statusSource = (code: string) => {
  const url = env(`ORION_STATUS_${code.toUpperCase()}_URL`), token = env(`ORION_STATUS_${code.toUpperCase()}_TOKEN`);
  return url && token && (probeAllowed(url) || insecureStatus()) ? { url, token } : null;
};

export async function refreshDeployments(admin: SupabaseClient, pid: string) {
  const token = env("GITHUB_TOKEN");
  if (!token || !(await trusted(admin, pid))) return { configured: false, checked: 0, errors: [] as string[] };
  const errors: string[] = [];
  let checked = 0;
  for (const s of await subsidiaries(admin, pid)) {
    if (!s.repository) continue;
    const r = await deploymentState(s.repository, token, githubBase());
    if ("error" in r) { errors.push(`${s.code}: ${r.error}`); continue; }
    checked++;
    await admin.from("core_deployments").upsert({ subsidiary_id: s.id, portfolio_id: pid, ...r, checked_at: new Date().toISOString() });
    const key = `deploy:${s.code}`;
    if (r.state === "failing") {
      await admin.rpc("rigel_raise_alert", {
        p_portfolio_id: pid, p_subsidiary_id: s.id, p_dedup_key: key, p_category: "infrastructure", p_severity: "warning",
        p_title: `${s.name}: build or deployment failing`, p_what: `The latest commit ${r.commit_sha.slice(0, 7)} has failing checks: ${r.failing.join(", ")}.`,
        p_why: "A failing build can stop the next release or mean the last one did not ship.", p_evidence: [{ source: "github", url: r.url, failing: r.failing }],
        p_recommended: "Open the failing check, then raise a task for the fix.", p_requires_human: true,
      });
    } else if (r.state === "passing") {
      await admin.rpc("rigel_resolve_alert", { p_portfolio_id: pid, p_dedup_key: key, p_note: `Checks pass on ${r.commit_sha.slice(0, 7)}.` });
    }
  }
  return { configured: true, checked, errors };
}

export async function refreshReports(admin: SupabaseClient, pid: string) {
  const errors: string[] = [];
  let checked = 0, configured = 0;
  for (const s of (await trusted(admin, pid)) ? await subsidiaries(admin, pid) : []) {
    const source = statusSource(s.code);
    if (!source) continue;
    configured++;
    const r = await fetchStatus(source.url, source.token);
    if ("error" in r) { errors.push(`${s.code}: ${r.error}`); continue; }
    checked++;
    const prior = (await admin.from("core_subsidiary_reports").select("issues").eq("subsidiary_id", s.id).maybeSingle()).data;
    await admin.from("core_subsidiary_reports").upsert({ subsidiary_id: s.id, portfolio_id: pid, ...r, fetched_at: new Date().toISOString() });
    await admin.from("group_subsidiaries").update({ integration_level: "records" }).eq("id", s.id);
    for (const i of r.issues) {
      await admin.rpc("rigel_raise_alert", {
        p_portfolio_id: pid, p_subsidiary_id: s.id, p_dedup_key: `report:${s.code}:${i.key}`, p_category: "operations", p_severity: i.severity,
        p_title: `${s.name}: ${i.title}`, p_what: i.detail || i.title, p_why: `Reported by ${s.name}'s own status endpoint.`,
        p_evidence: [{ source: "status_endpoint", reported_at: r.reported_at }], p_recommended: `Review with the ${s.name} team.`, p_requires_human: true,
      });
    }
    for (const old of ((prior?.issues ?? []) as { key: string }[])) {
      if (!r.issues.some((i) => i.key === old.key)) await admin.rpc("rigel_resolve_alert", { p_portfolio_id: pid, p_dedup_key: `report:${s.code}:${old.key}`, p_note: "No longer reported." });
    }
  }
  return { configured: configured > 0, checked, errors };
}

/** Rings at most one person per portfolio per run; rigel_calls_due applies preferences and limits. */
export async function ringIfNeeded(admin: SupabaseClient, pid: string) {
  const { config } = twilioConfig(env);
  if (!config || !(await trusted(admin, pid))) return { configured: false, placed: 0 };
  const { data } = await admin.rpc("rigel_calls_due", { p_portfolio_id: pid });
  let placed = 0;
  for (const due of (data ?? []) as { user_id: string; phone: string; reason: string; subject_id: string }[]) {
    if ((await ring(admin, pid, due.user_id, due.phone, due.reason, due.subject_id)).ok) placed++;
  }
  return { configured: true, placed };
}

async function ring(admin: SupabaseClient, pid: string, userId: string, phone: string, reason: string, subjectId: string | null) {
  const { config, missing } = twilioConfig(env);
  if (!config) return { ok: false as const, error: `phone_not_configured: ${missing.join(", ")}` };
  if (!(await trusted(admin, pid))) return { ok: false as const, error: "phone_not_configured: portfolio not trusted" };
  const { data: call, error } = await admin.from("core_calls").insert({ portfolio_id: pid, user_id: userId, reason, subject_id: subjectId }).select("id").single();
  if (error || !call) return { ok: false as const, error: "call_not_recorded" };
  const out = await placeCall(config, phone, call.id as string);
  if ("error" in out) {
    await admin.from("core_calls").update({ status: "failed", error: out.error, updated_at: new Date().toISOString() }).eq("id", call.id);
    return { ok: false as const, error: out.error };
  }
  await admin.from("core_calls").update({ status: "placed", provider_sid: out.sid, updated_at: new Date().toISOString() }).eq("id", call.id).eq("status", "queued");
  return { ok: true as const, callId: call.id as string };
}

const logProjects = (subs: Sub[]) => subs.flatMap((s) => {
  const ref = env(`ORION_LOG_${s.code.toUpperCase()}_REF`);
  return ref ? [{ s, ref }] : [];
});
/** Server errors in the last hour that raise an alert. */
const LOG_THRESHOLD = 5;

export async function refreshLogs(admin: SupabaseClient, pid: string) {
  const token = env("SUPABASE_LOGS_TOKEN");
  const projects = token && (await trusted(admin, pid)) ? logProjects(await subsidiaries(admin, pid)) : [];
  const errors: string[] = [];
  let checked = 0;
  for (const { s, ref } of projects) {
    const r = await logErrors(ref, token!, env("SUPABASE_API_BASE") ?? "https://api.supabase.com");
    if ("error" in r) { errors.push(`${s.code}: ${r.error}`); continue; }
    checked++;
    const key = `logs:${s.code}`;
    if (r.errors >= LOG_THRESHOLD) {
      await admin.rpc("rigel_raise_alert", {
        p_portfolio_id: pid, p_subsidiary_id: s.id, p_dedup_key: key, p_category: "infrastructure", p_severity: r.errors >= LOG_THRESHOLD * 10 ? "critical" : "warning",
        p_title: `${s.name}: server errors in the logs`, p_what: `${r.errors} server errors in the last hour, mostly ${r.paths[0]?.path ?? "unknown"}.`,
        p_why: "Members are seeing failures.", p_evidence: [{ source: "supabase_logs", paths: r.paths }], p_recommended: "Open the project's logs for these paths.", p_requires_human: true,
      });
    } else {
      await admin.rpc("rigel_resolve_alert", { p_portfolio_id: pid, p_dedup_key: key, p_note: `${r.errors} server errors in the last hour.` });
    }
  }
  return { configured: projects.length > 0, checked, errors };
}

const owners = async (admin: SupabaseClient, pid: string) =>
  ((await admin.from("portfolio_memberships").select("user_id").eq("portfolio_id", pid).eq("role", "owner").eq("status", "active")).data ?? []).map((m) => m.user_id as string);

export async function refreshCalendar(admin: SupabaseClient, pid: string) {
  const url = env("RIGEL_CALENDAR_ICS_URL");
  if (!url || !(await trusted(admin, pid))) return { configured: false, events: 0 };
  if (!probeAllowed(url) && !insecureStatus()) return { configured: true, events: 0, error: "calendar address not allowed" };
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(10000) });
  if (!res.ok) return { configured: true, events: 0, error: `calendar ${res.status}` };
  const text = await res.text();
  if (text.length > 5_000_000) return { configured: true, events: 0, error: "calendar too large" };
  const { parseCalendar } = await import("../_shared/rigel/calendar.ts");
  const events = parseCalendar(text, new Date(Date.now() - 3_600_000), new Date(Date.now() + 8 * 86_400_000));
  const fetched = new Date().toISOString();
  for (const user_id of await owners(admin, pid)) {
    if (events.length) await admin.from("core_calendar_events").upsert(events.map((e) => ({ portfolio_id: pid, user_id, ...e, fetched_at: fetched })));
    // Whatever the feed no longer holds was cancelled or moved.
    await admin.from("core_calendar_events").delete().eq("portfolio_id", pid).eq("user_id", user_id).lt("fetched_at", fetched);
  }
  return { configured: true, events: events.length };
}

const mailer = () => {
  const apiKey = env("RESEND_API_KEY"), from = env("RIGEL_EMAIL_FROM");
  return apiKey && from ? { apiKey, from, base: env("RESEND_API_BASE") ?? "https://api.resend.com" } : null;
};

/** Emails new alerts, approvals and briefings to members who switched this on, at their own sign-in address. */
export async function emailNotifications(admin: SupabaseClient, pid: string) {
  const mail = mailer();
  if (!mail || !(await trusted(admin, pid))) return { configured: false, sent: 0 };
  const users = ((await admin.from("core_email_prefs").select("user_id").eq("portfolio_id", pid).eq("enabled", true)).data ?? []).map((p) => p.user_id as string);
  if (!users.length) return { configured: true, sent: 0 };
  const { data: notes } = await admin.from("notifications").select("id, user_id, title, body")
    .eq("portfolio_id", pid).in("user_id", users).is("emailed_at", null).in("kind", ["core_alert", "core_briefing", "approval_required"])
    .gt("created_at", new Date(Date.now() - 3_600_000).toISOString()).limit(20);
  let sent = 0;
  for (const n of notes ?? []) {
    const { data } = await admin.auth.admin.getUserById(n.user_id as string);
    const to = data.user?.email;
    if (!to) continue;
    const out = await sendEmail({ from: mail.from, to, subject: `Rigel: ${n.title}`, text: `${n.title}\n\n${n.body ?? ""}`, key: `note-${n.id}` }, mail.apiKey, mail.base);
    if ("error" in out) { console.error("email_failed", out.error); continue; }
    sent++;
    await admin.from("notifications").update({ emailed_at: new Date().toISOString() }).eq("id", n.id);
  }
  return { configured: true, sent };
}

const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

/** The configured key pair, or one generated once and kept in the database vault. */
async function pushKeys(admin: SupabaseClient): Promise<{ publicKey: string; privateKey: string; subject: string } | null> {
  const subject = env("VAPID_SUBJECT") ?? appOrigin();
  const publicKey = env("VAPID_PUBLIC_KEY"), privateKey = env("VAPID_PRIVATE_KEY");
  if (publicKey && privateKey) return { publicKey, privateKey, subject };
  const stored = await admin.rpc("core_push_keys");
  let pair = stored.data as { public?: string; private?: string } | null;
  if (!pair && !stored.error) {
    const made = (await import("npm:web-push@3.6.7")).default.generateVAPIDKeys();
    pair = (await admin.rpc("core_store_push_keys", { p_public: made.publicKey, p_private: made.privateKey })).data as typeof pair;
  }
  return pair?.public && pair.private ? { publicKey: pair.public, privateKey: pair.private, subject } : null;
}

/** Sends new core notifications to the browsers and phones their owner subscribed. */
export async function pushNotifications(admin: SupabaseClient, pid: string) {
  const keys = await pushKeys(admin);
  if (!keys) return { configured: false, sent: 0 };
  const { data: notes } = await admin.from("notifications").select("id, user_id, title, kind")
    .eq("portfolio_id", pid).is("pushed_at", null).in("kind", ["core_alert", "core_briefing", "approval_required"])
    .gt("created_at", new Date(Date.now() - 3_600_000).toISOString()).limit(20);
  if (!notes?.length) return { configured: true, sent: 0 };
  const webpush = (await import("npm:web-push@3.6.7")).default;
  webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
  let sent = 0;
  for (const n of notes) {
    const { data: subs } = await admin.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", n.user_id);
    for (const s of subs ?? []) {
      if (!PUSH_HOSTS.test(new URL(s.endpoint as string).hostname)) continue;
      try {
        // Title only: lock screens are not private.
        await webpush.sendNotification({ endpoint: s.endpoint as string, keys: { p256dh: s.p256dh as string, auth: s.auth as string } },
          JSON.stringify({ title: "RIGEL", body: String(n.title).slice(0, 120) }), { TTL: 3600, timeout: 8000 });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);
        else console.error("push_failed", code ?? (e as Error).message);
      }
    }
    await admin.from("notifications").update({ pushed_at: new Date().toISOString() }).eq("id", n.id);
  }
  return { configured: true, sent };
}

export type RigelDeps = {
  admin: SupabaseClient; userClient: SupabaseClient; userId: string;
  requireRole: (portfolioId: string, roles: string[]) => Promise<boolean>;
};

export async function handleRigel(action: string, body: Record<string, unknown>, d: RigelDeps): Promise<Result | null> {
  if (!["core_call_me", "core_refresh", "core_create_issue", "core_capabilities", "core_send_email", "core_discard_email"].includes(action)) return null;
  const pid = String(body.portfolio_id ?? "");
  // Only the owner sends mail in the company's name.
  const roles = action === "core_capabilities" ? ["owner", "admin", "editor", "viewer"] : action === "core_send_email" ? ["owner"] : ["owner", "admin"];
  if (!UUID.test(pid) || !(await d.requireRole(pid, roles))) return fail(403, "access_denied");

  const allowed = await trusted(d.admin, pid);
  if (action === "core_capabilities") {
    if (!allowed) {
      return { status: 200, body: { phone: false, phone_missing: [], push_public_key: (await pushKeys(d.admin))?.publicKey ?? null,
        email: false, calendar: false, log_projects: [], github: false, status_endpoints: [] } };
    }
    const subs = await subsidiaries(d.admin, pid);
    return { status: 200, body: {
      phone: twilioConfig(env).config !== null, phone_missing: twilioConfig(env).missing,
      push_public_key: (await pushKeys(d.admin))?.publicKey ?? null,
      email: mailer() !== null, calendar: Boolean(env("RIGEL_CALENDAR_ICS_URL")),
      log_projects: env("SUPABASE_LOGS_TOKEN") ? logProjects(subs).map((p) => p.s.code) : [],
      github: Boolean(env("GITHUB_TOKEN")), status_endpoints: subs.filter((s) => statusSource(s.code)).map((s) => s.code),
    } };
  }
  if (action === "core_refresh") {
    return { status: 200, body: { deployments: await refreshDeployments(d.admin, pid), reports: await refreshReports(d.admin, pid), logs: await refreshLogs(d.admin, pid),
      calendar: await refreshCalendar(d.admin, pid).catch(() => ({ configured: true, events: 0, error: "calendar unreadable" })) } };
  }
  if (action === "core_call_me") {
    const { data: contact } = await d.admin.from("core_contacts").select("phone").eq("portfolio_id", pid).eq("user_id", d.userId).maybeSingle();
    if (!contact) return fail(409, "no_phone_contact");
    const { count } = await d.admin.from("core_calls").select("id", { count: "exact", head: true })
      .eq("user_id", d.userId).eq("reason", "test").gt("created_at", new Date(Date.now() - 3_600_000).toISOString());
    if ((count ?? 0) >= 5) return fail(429, "too_many_calls");
    const out = await ring(d.admin, pid, d.userId, contact.phone as string, "test", null);
    return out.ok ? { status: 200, body: { call_id: out.callId, status: "placed" } } : fail(out.error.startsWith("phone_not_configured") ? 503 : 502, out.error);
  }

  if (action === "core_send_email" || action === "core_discard_email") {
    const emailId = String(body.email_id ?? "");
    if (!UUID.test(emailId)) return fail(400, "invalid_request");
    if (action === "core_discard_email") {
      await d.admin.from("core_emails").update({ status: "discarded" }).eq("id", emailId).eq("portfolio_id", pid).in("status", ["draft", "failed"]);
      return { status: 200, body: { status: "discarded" } };
    }
    const mail = mailer();
    if (!mail || !allowed) return fail(503, "email_not_configured");
    // Claiming the draft first means two presses cannot send it twice.
    const { data: draft } = await d.admin.from("core_emails").update({ status: "sending", approved_by: d.userId })
      .eq("id", emailId).eq("portfolio_id", pid).in("status", ["draft", "failed"]).select("to_address, subject, body").maybeSingle();
    if (!draft) return fail(409, "email_not_ready");
    const out = await sendEmail({ from: mail.from, to: draft.to_address as string, subject: draft.subject as string, text: draft.body as string, key: emailId }, mail.apiKey, mail.base);
    const ok = "id" in out;
    await d.admin.from("core_emails").update({ status: ok ? "sent" : "failed", error: ok ? "" : out.error, sent_at: ok ? new Date().toISOString() : null }).eq("id", emailId);
    return ok ? { status: 200, body: { status: "sent" } } : fail(502, "email_not_sent", { detail: out.error });
  }

  // core_create_issue
  const itemId = String(body.action_item_id ?? "");
  if (!UUID.test(itemId)) return fail(400, "invalid_request");
  const token = env("GITHUB_TOKEN");
  if (!token || !allowed) return fail(503, "github_not_configured");
  // Read with the caller's rights.
  const { data: item } = await d.userClient.from("action_items")
    .select("id, task_ref, description, acceptance_criteria, status, authority_level, company_id, portfolio_id").eq("id", itemId).maybeSingle();
  if (!item || item.portfolio_id !== pid) return fail(404, "action_not_found");
  if (!["assigned", "accepted", "in_progress"].includes(item.status as string)) return fail(409, "action_not_ready", { detail: `The action is ${item.status}.` });
  if ((item.authority_level as number) >= 3) {
    const { count } = await d.admin.from("approval_requests").select("id", { count: "exact", head: true })
      .eq("subject_type", "action_item").eq("subject_id", itemId).eq("status", "approved");
    if (!count) return fail(409, "approval_required");
  }
  const subs = await subsidiaries(d.admin, pid);
  const tagged = /^\[([^\]]+)\]/.exec(item.description as string)?.[1];
  const { data: byCompany } = await d.admin.from("group_subsidiaries").select("repository").eq("portfolio_id", pid).eq("company_id", item.company_id).maybeSingle();
  const repo = (tagged ? subs.find((s) => s.name === tagged)?.repository : (byCompany?.repository as string | undefined)) ?? null;
  if (!repo) return fail(409, "no_repository");

  const { data: run, error: claimError } = await d.admin.from("core_executions")
    .insert({ portfolio_id: pid, action_item_id: itemId, kind: "github_issue", requested_by: d.userId, status: "executing" }).select("id").single();
  if (claimError || !run) return fail(409, "already_executed");
  const out = await createIssue(repo, `[${item.task_ref}] ${String(item.description).slice(0, 150)}`,
    `${item.description}\n\n**Done when:** ${item.acceptance_criteria}\n\nOpened by RIGEL from ${item.task_ref} at the founder's request.`, token, githubBase());
  const done = "url" in out;
  await d.admin.from("core_executions").update({ status: done ? "completed" : "failed", result_url: done ? out.url : "", error: done ? "" : out.error, updated_at: new Date().toISOString() }).eq("id", run.id);
  return done ? { status: 200, body: { status: "completed", url: out.url, repository: repo } } : fail(502, "issue_not_created", { detail: out.error });
}
