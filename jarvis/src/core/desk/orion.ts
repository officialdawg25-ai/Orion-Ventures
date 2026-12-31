// Orion's own records, read as the signed-in person. The database decides what that person may see; nothing here can write to it.
import { ORION_URL } from "./businesses";
import { Unavailable, type Read, type Reader } from "./net";
import type { Account } from "./types";
/** Orion's public browser key, the same one its website ships. It opens nothing without a signed-in person. */
const PUBLIC_KEY = "sb_publishable_tWP4TVycF76IrC3OmpXV2A_sx5_AXUp";
/** The shape Supabase's own library stores, so the website and JARVIS in one browser share one sign-in. */
export type Session = { access_token: string; refresh_token: string; expires_at: number; token_type?: string; user?: { id?: string; email?: string } } & Record<string, unknown>;
export interface Vault { load(): Promise<string | null> | string | null; save(v: string | null): Promise<void> | void }
type Q = Record<string, any>;
export type Company = { id: string; code: string; name: string; integration_level: string; health_status: string; last_checked_at: string | null; monitoring_enabled: boolean };
export type Alert = { id: string; subsidiary_id: string | null; category: string; severity: string; title: string; what_happened: string; recommended_response: string; last_seen_at: string; occurrences: number };
export type Metric = { key: string; label: string; value: number; unit: string };
const NO = "You're not signed in to Orion", SIGN = () => new Unavailable(NO, true);

export class Orion {
  private s: Session | null = null; private state: Account["state"] = "out"; private folio: { id: string; name: string; currency: string } | null = null; private role = ""; private note = ""; private busy: Promise<void> | null = null; private seq = 0;
  constructor(private r: Reader, private vault: Vault, private changed: (a: Account) => void = () => {}, private now = () => Date.now()) {}
  get account(): Account { return { ...(this.role ? { role: this.role } : {}), state: this.state, email: this.s?.user?.email ?? "", portfolio: this.folio?.name ?? "", ...(this.note ? { note: this.note } : {}) }; }
  private tell() { this.changed(this.account); }
  private parse(t: string | null): Session | null { try { const x = JSON.parse(t ?? "null"); return x && typeof x.access_token === "string" && typeof x.refresh_token === "string" ? { ...x, expires_at: Number(x.expires_at) || 0 } : null; } catch { return null; } }
  /** Picks up an earlier sign-in. */
  async start() { this.s = this.parse(await this.vault.load()); this.state = this.s ? "in" : "out"; this.tell(); if (this.s) await this.open().catch(() => {}); }
  private auth(grant: string, body: object) { return this.r.net.request(`${ORION_URL}/auth/v1/token?grant_type=${grant}`, { method: "POST", headers: { apikey: PUBLIC_KEY, "content-type": "application/json" }, body: JSON.stringify(body) }); }
  private async keep(text: string) { const x = JSON.parse(text) as Session & { expires_in?: number }; this.s = { ...x, expires_at: x.expires_at ?? Math.floor(this.now() / 1000) + (x.expires_in ?? 3600) }; this.state = "in"; await this.vault.save(JSON.stringify(this.s)); }
  async signIn(email: string, password: string): Promise<{ ok: boolean; message: string }> {
    const id = ++this.seq; let a; try { a = await this.auth("password", { email: email.trim(), password }); } catch { return { ok: false, message: "I couldn't reach Orion. Check your connection and try again." }; }
    if (id !== this.seq) return { ok: false, message: "" };
    if (a.status !== 200) { let c = ""; try { const j = JSON.parse(a.body); c = j.error_code ?? j.code ?? j.error ?? ""; } catch { /* not JSON */ }
      return { ok: false, message: /invalid/.test(c) || a.status === 400 && !c ? "That email and password don't match an Orion account." : /not_confirmed/.test(c) ? "That account's email hasn't been confirmed yet. Open the link in the email first." : a.status === 429 ? "Too many tries. Wait a minute, then try again." : `Orion refused the sign-in (${a.status}).` }; }
    this.r.forget(true); this.folio = null; await this.keep(a.body); try { await this.open(); } catch (e) { this.note = (e as Error).message; } this.tell();
    const now = this.account; return { ok: true, message: now.portfolio ? `Signed in. Showing ${now.portfolio}.` : `Signed in. ${this.note}` };
  }
  async signOut() {
    this.seq++; const s = this.s; this.s = null; this.folio = null; this.role = ""; this.note = ""; this.state = "out"; this.r.forget(true); await this.vault.save(null); this.tell();
    if (s) await this.r.net.request(`${ORION_URL}/auth/v1/logout?scope=local`, { method: "POST", headers: { apikey: PUBLIC_KEY, authorization: `Bearer ${s.access_token}` } }).catch(() => {}); // also ends it on the server
  }
  private async fresh(force = false): Promise<Session> {
    // The website may have renewed or ended the shared sign-in meanwhile.
    const other = this.parse(await this.vault.load()); if (!other) { if (this.s) { this.s = null; this.folio = null; this.state = "out"; this.r.forget(true); this.tell(); } throw SIGN(); }
    if (other.access_token !== this.s?.access_token) { if (other.user?.id !== this.s?.user?.id) { this.r.forget(true); this.folio = null; } this.s = other; this.state = "in"; force = false; }
    if (!force && this.s!.expires_at * 1000 - this.now() > 60_000) return this.s!;
    this.busy ??= (async () => {
      const a = await this.auth("refresh_token", { refresh_token: this.s!.refresh_token });
      if (a.status === 200) await this.keep(a.body);
      else if (a.status === 400 || a.status === 401 || a.status === 403) { this.s = null; this.folio = null; this.state = "expired"; this.r.forget(true); await this.vault.save(null); this.tell(); throw new Unavailable("Your Orion sign-in has ended. Sign in again", true); }
      else throw new Unavailable(`Orion answered with an error (${a.status})`);
    })().finally(() => { this.busy = null; });
    await this.busy; return this.s!;
  }
  private async rows<T>(q: string): Promise<T[]> {
    for (let again = false; ; again = true) {
      const s = await this.fresh(again), x = await this.r.net.request(`${ORION_URL}/rest/v1/${q}`, { headers: { apikey: PUBLIC_KEY, authorization: `Bearer ${s.access_token}`, accept: "application/json" } });
      if (x.status === 200) return JSON.parse(x.body) as T[]; if (x.status === 401 && !again) continue;
      throw new Unavailable(x.status === 401 || x.status === 403 ? "This Orion account isn't allowed to see that" : `Orion's database answered with an error (${x.status})`);
    }
  }
  private async open(): Promise<string> {
    if (this.folio) return this.folio.id; const l = await this.rows<Q>("portfolios?select=id,name,base_currency&order=created_at&limit=1");
    if (!l.length) throw new Unavailable("This Orion account has no portfolio yet. Create it on the Orion site first");
    this.folio = { id: l[0].id, name: l[0].name, currency: l[0].base_currency ?? "" }; this.note = ""; this.role = "";
    // The person's role is Orion's own. It is shown here; the database is what enforces it.
    const me = this.s?.user?.id; if (me) try { this.role = String((await this.rows<Q>(`portfolio_memberships?portfolio_id=eq.${l[0].id}&user_id=eq.${encodeURIComponent(me)}&status=eq.active&select=role&limit=1`))[0]?.role ?? ""); } catch { /* the role stays unknown */ }
    this.tell(); return l[0].id;
  }
  private async table<T>(key: string, name: string, q: (id: string) => string, state?: "historical"): Promise<Read<T[]>> {
    if (!this.s) throw this.state === "expired" ? new Unavailable("Your Orion sign-in has ended. Sign in again", true) : SIGN();
    return this.r.read(key, name, async () => this.rows<T>(q(await this.open())), { secret: true, state, hold: 60_000 });
  }
  get signedIn() { return !!this.s; }
  get currency() { return this.folio?.currency ?? ""; }
  async companies() {
    const r = await this.table<Company>("companies", "Orion's company register", (p) => `group_subsidiaries?portfolio_id=eq.${p}&select=id,code,name,integration_level,health_status,last_checked_at,monitoring_enabled`);
    if (!r.value.length) throw new Unavailable("Orion's intelligence core isn't installed for this portfolio yet. Open the Command centre on the Orion site and choose Install"); return r;
  }
  private async id(code: string) { const c = (await this.companies()).value.find((x) => x.code === code); if (!c) throw new Unavailable("That company isn't in this portfolio's register"); return c.id; }
  alerts() { return this.table<Alert>("alerts", "Orion's open alerts", (p) => `core_alerts?portfolio_id=eq.${p}&status=in.(open,acknowledged)&select=id,subsidiary_id,category,severity,title,what_happened,recommended_response,last_seen_at,occurrences&order=last_seen_at.desc&limit=100`); }
  async alertsOf(code: string) { const id = await this.id(code), r = await this.alerts(); return { ...r, value: r.value.filter((a) => a.subsidiary_id === id) }; }
  async health(code: string, days: number) { const id = await this.id(code), since = new Date(this.now() - days * 86_400_000).toISOString().slice(0, 13); return this.table<{ checked_at: string; outcome: string; http_status: number | null; latency_ms: number | null; error: string }>(`health/${code}/${days}`, "Orion's health checks", (p) => `subsidiary_health_checks?portfolio_id=eq.${p}&subsidiary_id=eq.${id}&checked_at=gte.${encodeURIComponent(`${since}:00:00Z`)}&select=checked_at,outcome,http_status,latency_ms,error&order=checked_at.desc&limit=1000`, "historical"); }
  /** What the company itself reported: counts and totals only. Null when it has never reported. */
  async report(code: string): Promise<Read<{ metrics: Metric[]; reported: number; code: string } | null>> { const id = await this.id(code), r = await this.reports(); const x = r.value.find((q) => q.subsidiary_id === id); return { source: x ? { ...r.source, name: `${r.source.name}, as of ${new Date(x.reported_at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`, state: this.now() - Date.parse(x.reported_at) > 3_600_000 ? "historical" : r.source.state } : r.source, value: x ? { metrics: (x.metrics ?? []).filter((m) => typeof m?.value === "number" && Number.isFinite(m.value)), reported: Date.parse(x.reported_at), code } : null }; }
  private reports() { return this.table<{ subsidiary_id: string; reported_at: string; metrics: Metric[] }>("reports", "The company's own report to Orion", (p) => `core_subsidiary_reports?portfolio_id=eq.${p}&select=subsidiary_id,reported_at,metrics`); }
  agents() { return this.table<{ id: string; display_name: string; title: string; configuration_status: string; availability: string; unavailability_reason: string; agent_kind: string | null }>("agents", "Orion's AI agents", (p) => `executive_agents?portfolio_id=eq.${p}&select=id,display_name,title,configuration_status,availability,unavailability_reason,agent_kind&order=display_name&limit=100`); }
  runs(days: number) { return this.table<{ agent_id: string | null; status: string; cost_usd: number | null; started_at: string }>(`runs/${days}`, "Orion's record of AI work", (p) => `agent_model_runs?portfolio_id=eq.${p}&started_at=gte.${new Date(this.now() - days * 86_400_000).toISOString().slice(0, 10)}&select=agent_id,status,cost_usd,started_at&order=started_at.desc&limit=1000`, "historical"); }
  budget() { return this.table<{ monthly_cap_usd: number; spent_usd: number; reserved_usd: number; period_start: string }>("budget", "Orion's AI budget", (p) => `ai_budgets?portfolio_id=eq.${p}&select=monthly_cap_usd,spent_usd,reserved_usd,period_start`); }
  tasks() { return this.table<{ task_ref: string; description: string; status: string; priority: string; deadline: string | null; updated_at: string }>("tasks", "Orion's task list", (p) => `action_items?portfolio_id=eq.${p}&status=not.in.(completed,failed,cancelled)&select=task_ref,description,status,priority,deadline,updated_at&order=updated_at.desc&limit=60`); }
  /** What Orion was told to remember. The database leaves out what this person's role may not read. */
  memory() { return this.table<{ kind: string; title: string; body: string; sensitivity: string; source_type: string; subsidiary_id: string | null; updated_at: string }>("memory", "Orion's corporate memory", (p) => `corporate_memory?portfolio_id=eq.${p}&status=eq.active&select=kind,title,body,sensitivity,source_type,subsidiary_id,updated_at&order=updated_at.desc&limit=40`, "historical"); }
  /** Mail that Orion prepared or sent. The texts themselves stay on the Orion site. */
  emails() { return this.table<{ to_address: string; subject: string; status: string; error: string; created_at: string; sent_at: string | null }>("emails", "Orion's mail drafts", (p) => `core_emails?portfolio_id=eq.${p}&status=neq.discarded&select=to_address,subject,status,error,created_at,sent_at&order=created_at.desc&limit=20`); }
  calendar() { return this.table<{ title: string; starts_at: string; ends_at: string; all_day: boolean; fetched_at: string }>("calendar", "Your calendar, as Orion last fetched it", (p) => `core_calendar_events?portfolio_id=eq.${p}&ends_at=gte.${encodeURIComponent(new Date(this.now()).toISOString())}&select=title,starts_at,ends_at,all_day,fetched_at&order=starts_at&limit=12`); }
  meetings() { return this.table<{ title: string; objective: string; status: string; scheduled_start: string }>("meetings", "Orion's boardroom", (p) => `meetings?portfolio_id=eq.${p}&status=in.(scheduled,in_progress)&select=title,objective,status,scheduled_start&order=scheduled_start&limit=12`); }
  approvals() { return this.table<{ summary: string; authority_level: number; created_at: string }>("approvals", "Orion's approval requests", (p) => `approval_requests?portfolio_id=eq.${p}&status=eq.pending&select=summary,authority_level,created_at&order=created_at&limit=60`); }
}
