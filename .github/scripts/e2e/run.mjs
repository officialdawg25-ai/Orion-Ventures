// End-to-end tests of the intelligence core: real migrations in Postgres, served by a real PostgREST,
// called by the real boardroom edge function running under Deno.
// Stand-ins: the auth endpoint (/auth/v1/user) and the model provider. No model is verified here.
// Needs: an empty Postgres prepared by test-e2e-core.sh, `postgrest` and `deno` on PATH (or POSTGREST_BIN).
import { spawn, execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SECRET = "e2e-only-secret-e2e-only-secret-e2e-only";
const CRON = "e2e-cron-secret-e2e-cron-secret-0001";
const PGHOST = process.env.PGHOST ?? "localhost", PGPORT = process.env.PGPORT ?? "5432";
const FOUNDER = "e1000000-0000-4000-8000-000000000001", VIEWER = "e2000000-0000-4000-8000-000000000002", OUTSIDER = "e3000000-0000-4000-8000-000000000003";
const PID = "ee000000-0000-4000-8000-000000000001";

const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const jwt = (claims) => {
  const head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, ...claims })}`;
  return `${head}.${createHmac("sha256", SECRET).update(head).digest("base64url")}`;
};
const ANON = jwt({ role: "anon" }), SERVICE = jwt({ role: "service_role" });
const token = (sub) => jwt({ role: "authenticated", sub, aud: "authenticated" });

// ---- Supabase-shaped gateway: /auth/v1/user and /rest/v1/* in front of PostgREST.
const gateway = http.createServer((req, res) => {
  // The server looking up a member's sign-in address.
  if (req.url.startsWith("/auth/v1/admin/users/")) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ id: req.url.split("/").pop(), email: "founder@example.test" }));
  }
  if (req.url.startsWith("/auth/v1/user")) {
    const [h, p, sig] = (req.headers.authorization ?? "").replace("Bearer ", "").split(".");
    const good = sig && createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") === sig;
    const claims = good ? JSON.parse(Buffer.from(p, "base64url")) : null;
    res.writeHead(claims?.sub ? 200 : 401, { "content-type": "application/json" });
    return res.end(JSON.stringify(claims?.sub ? { id: claims.sub, aud: "authenticated", role: "authenticated" } : { msg: "invalid token" }));
  }
  const up = http.request({ host: "127.0.0.1", port: 54322, method: req.method, path: req.url.replace(/^\/rest\/v1/, ""), headers: req.headers },
    (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(up);
});

// ---- Stand-in model provider (Anthropic Messages shape). `model.mode` chooses what it does.
const model = { mode: "ok", calls: [] };
const provider = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    model.calls.push(JSON.parse(body));
    if (model.mode === "error") { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "x" } })); }
    const reply = { reply: "Stand-in analysis.", spoken: "Stand-in analysis.", uncertainties: ["Stand-in."], cited_evidence: ["alert:not-real"], proposed_actions: [
      { description: "Deploy the fix to production now", acceptance_criteria: "Deployed.", role_key: "orion.group_cto", subsidiary_code: "vybe", authority_level: 1, reason: "Urgent." }] };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "msg_e2e", type: "message", role: "assistant", model: "stand-in", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(reply) }], usage: { input_tokens: 100, output_tokens: 50 } }));
  });
});

// ---- Stand-ins for Twilio, GitHub and a subsidiary's status endpoint.
const outside = { calls: [], issues: [], mails: [], logs: 0, runs: "failure", issuesReported: [{ key: "queue", severity: "warning", title: "Enquiry queue is growing", detail: "Test issue." }] };
const services = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const json = (status, value) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url.includes("/Calls.json")) {
      outside.calls.push({ auth: req.headers.authorization, form: Object.fromEntries(new URLSearchParams(body)) });
      return json(201, { sid: `CA${outside.calls.length}` });
    }
    if (req.url.endsWith("/commits/HEAD")) return json(200, { sha: "a".repeat(40) });
    if (req.url.includes("/check-runs")) return json(200, { check_runs: [{ name: "build", status: "completed", conclusion: outside.runs }] });
    if (req.url.endsWith("/issues") && req.method === "POST") {
      outside.issues.push({ url: req.url, ...JSON.parse(body) });
      return json(201, { html_url: `https://github.test/issues/${outside.issues.length}` });
    }
    if (req.url === "/emails") {
      outside.mails.push({ key: req.headers["idempotency-key"], auth: req.headers.authorization, ...JSON.parse(body) });
      return json(200, { id: `mail-${outside.mails.length}` });
    }
    if (req.url.includes("/analytics/endpoints/logs?")) return json(200, { result: outside.logs ? [{ path: "/functions/v1/pay?user=secret", errors: outside.logs }] : [] });
    if (req.url === "/calendar.ics") {
      const stamp = (ms) => new Date(Date.now() + ms).toISOString().replace(/[-:]|\.\d+/g, "");
      res.writeHead(200, { "content-type": "text/calendar" });
      return res.end(["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:board@e2e", `DTSTART:${stamp(7_200_000)}`, `DTEND:${stamp(10_800_000)}`, "SUMMARY:Investor <call>", "END:VEVENT",
        "BEGIN:VEVENT", "UID:standup@e2e", "DTSTART:20200101T060000Z", "DTEND:20200101T061500Z", "RRULE:FREQ=DAILY", "SUMMARY:Daily standup", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"));
    }
    if (req.url === "/orion-status") {
      if (req.headers.authorization !== "Bearer status-token") return json(401, {});
      return json(200, { generated_at: new Date().toISOString(), metrics: [{ key: "sales_30d", label: "Sales, 30 days", value: 1250, unit: "ZAR" }, { key: "open_enquiries", label: "Open enquiries", value: 3, unit: "" }, { key: "bad", label: "Bad", value: "nine" }], issues: outside.issuesReported });
    }
    json(404, {});
  });
});
const PHONE = "http://127.0.0.1:8001/rigel-phone";
const OUTSIDE = "http://127.0.0.1:54324";
const integrations = {
  TWILIO_ACCOUNT_SID: "AC_e2e", TWILIO_AUTH_TOKEN: "twilio-e2e-token", TWILIO_FROM_NUMBER: "+15005550006", TWILIO_API_BASE: OUTSIDE, RIGEL_PHONE_URL: PHONE,
  GITHUB_TOKEN: "github-e2e", GITHUB_API_BASE: OUTSIDE, ORION_STATUS_NOCTRA_URL: `${OUTSIDE}/orion-status`, ORION_STATUS_NOCTRA_TOKEN: "status-token", RIGEL_ALLOW_INSECURE_STATUS_URLS: "true",
  RESEND_API_KEY: "resend-e2e", RIGEL_EMAIL_FROM: "rigel@example.test", RESEND_API_BASE: OUTSIDE,
  SUPABASE_LOGS_TOKEN: "logs-e2e", SUPABASE_API_BASE: OUTSIDE, ORION_LOG_VYBE_REF: "abcdefghijklmnopqrst", RIGEL_CALENDAR_ICS_URL: `${OUTSIDE}/calendar.ics`,
};

/** A webhook exactly as Twilio signs it. */
const ring = async (query, params = {}, { sign = true } = {}) => {
  const data = PHONE + query + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const signature = sign ? createHmac("sha1", integrations.TWILIO_AUTH_TOKEN).update(data).digest("base64") : "forged";
  const r = await fetch(`http://127.0.0.1:8001/rigel-phone${query}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature }, body: new URLSearchParams(params).toString() });
  return { status: r.status, xml: await r.text() };
};

const children = [];
const start = (cmd, args, env) => {
  const c = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  c.log = "";
  c.stdout.on("data", (d) => (c.log += d)); c.stderr.on("data", (d) => (c.log += d));
  children.push(c);
  return c;
};
const until = async (url, what, child) => {
  for (let i = 0; i < 300; i++) {
    try { await fetch(url); return; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error(`${what} did not start:\n${child.log}`);
};

const FN = "http://127.0.0.1:8000";
const startFunction = async (extra = {}, name = "boardroom", port = 8000) => {
  const c = start("deno", ["run", "--no-config", "--node-modules-dir=none", "--allow-net", "--allow-env", "--allow-read", path.join(root, `supabase/functions/${name}/index.ts`)], {
    DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${port}`, ...integrations,
    SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, ORION_CORE_CRON_SECRET: CRON,
    NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", ANTHROPIC_API_KEY: "", ...extra,
  });
  await until(`http://127.0.0.1:${port}`, `${name} function`, c);
  return c;
};

const call = async (user, body, headers = {}) => {
  const r = await fetch(FN, { method: "POST", headers: { authorization: `Bearer ${user ? token(user) : ANON}`, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const rest = async (user, pathname, init = {}) => {
  const r = await fetch(`http://127.0.0.1:54321/rest/v1/${pathname}`, { ...init, headers: { authorization: `Bearer ${user ? token(user) : SERVICE}`, apikey: ANON, "content-type": "application/json", prefer: "return=representation", ...(init.headers ?? {}) } });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const must = async (promise) => {
  const r = await promise;
  if (r.status >= 300) throw new Error(`setup failed: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

let failures = 0, passes = 0;
const check = (ok, label, detail) => {
  if (ok) { passes++; console.log(`PASS: ${label}`); } else { failures++; console.log(`FAIL: ${label}${detail === undefined ? "" : ` -> ${JSON.stringify(detail).slice(0, 600)}`}`); }
};
const say = (user, message, extra = {}) => call(user, { action: "core_message", portfolio_id: PID, message, ...extra });

async function main() {
  await new Promise((r) => gateway.listen(54321, "127.0.0.1", r));
  await new Promise((r) => provider.listen(54323, "127.0.0.1", r));
  await new Promise((r) => services.listen(54324, "127.0.0.1", r));
  const pg = start(process.env.POSTGREST_BIN ?? "postgrest", [], {
    PGRST_DB_URI: `postgres://authenticator:authenticator@${PGHOST.startsWith("/") ? "" : PGHOST}:${PGPORT}/postgres${PGHOST.startsWith("/") ? `?host=${PGHOST}` : ""}`,
    PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: "54322",
  });
  await until("http://127.0.0.1:54322/", "PostgREST", pg);
  let fn = await startFunction();

  await must(rest(FOUNDER, "portfolios", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ id: PID, name: "Orion Ventures", created_by: FOUNDER }) }));
  await must(rest(FOUNDER, "rpc/boardroom_install_group", { method: "POST", body: JSON.stringify({ p_portfolio_id: PID }) }));
  check((await must(rest(FOUNDER, "rpc/core_install", { method: "POST", body: JSON.stringify({ p_portfolio_id: PID }) }))) === 8, "the founder installs the core through the API");

  // ---- a stranger's own portfolio gets none of the business's keys
  const stranger = "ee000000-0000-4000-8000-000000000002";
  await must(rest(OUTSIDER, "portfolios", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ id: stranger, name: "Stranger", created_by: OUTSIDER }) }));
  await must(rest(OUTSIDER, "rpc/boardroom_install_group", { method: "POST", body: JSON.stringify({ p_portfolio_id: stranger }) }));
  await must(rest(OUTSIDER, "rpc/core_install", { method: "POST", body: JSON.stringify({ p_portfolio_id: stranger }) }));
  const theirs = (await call(OUTSIDER, { action: "core_capabilities", portfolio_id: stranger })).body;
  check(theirs.phone === false && theirs.email === false && theirs.github === false && theirs.calendar === false && theirs.status_endpoints.length === 0, "an untrusted portfolio sees no outside service", theirs);
  const pulled = (await call(OUTSIDER, { action: "core_refresh", portfolio_id: stranger })).body;
  check(pulled.deployments.checked === 0 && pulled.reports.checked === 0 && pulled.logs.checked === 0 && pulled.calendar.events === 0, "an untrusted portfolio pulls no company data", pulled);
  await must(rest(OUTSIDER, "rpc/rigel_save_contact", { method: "POST", body: JSON.stringify({ p_portfolio_id: stranger, p_phone: "+27829999999", p_pin: "135790", p_quiet_start: 0, p_quiet_end: 0 }) }));
  check((await call(OUTSIDER, { action: "core_call_me", portfolio_id: stranger })).status === 503, "an untrusted portfolio cannot place a call");
  // The stranger is removed so the rest of the run sees only the business.
  execFileSync("psql", ["-q", "-v", "ON_ERROR_STOP=1", "-c", `delete from public.core_settings where portfolio_id = '${stranger}'; delete from public.core_contacts where portfolio_id = '${stranger}'; insert into private.trusted_portfolios (portfolio_id) values ('${PID}')`]);
  // The app has no way to add members yet, so the fixture does it as the server would.
  await must(rest(null, "portfolio_memberships", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ portfolio_id: PID, user_id: VIEWER, role: "viewer" }) }));

  // ---- conversation
  const clientId = randomUUID();
  const hello = await say(FOUNDER, "Good morning, J.A.R.V.I.S.", { client_message_id: clientId });
  check(hello.status === 200 && hello.body.message?.answered_from === "records" && hello.body.model_gateway === "not_configured", "a greeting is answered from records and recorded", hello);
  const thread = hello.body.thread_id;
  const again = await say(FOUNDER, "Good morning, J.A.R.V.I.S.", { client_message_id: clientId, thread_id: thread });
  check(again.body.duplicate === true && again.body.message?.id === hello.body.message?.id, "a retried message is answered once", again);
  const stored = await rest(FOUNDER, `core_messages?thread_id=eq.${thread}&select=role`);
  check(stored.body?.length === 2, "the founder reads both sides of the conversation", stored);
  const vybe = await say(FOUNDER, "How is VYBE performing?", { thread_id: thread });
  const follow = await say(FOUNDER, "Can Noctra Hours help solve it?", { thread_id: thread });
  check(vybe.body.message?.subsidiary_codes?.includes("vybe") && follow.body.route?.intent === "capability", "follow-ups keep the thread and are routed", [vybe.body.route, follow.body.route]);
  const money = await say(FOUNDER, "Prepare a financial overview of all subsidiaries.", { thread_id: thread });
  check(/not connected|no financial/i.test(money.body.message?.content ?? ""), "no financial figures are invented", money.body.message?.content);

  // ---- permissions
  check((await say(OUTSIDER, "Give me the briefing")).status === 403, "a non-member gets nothing");
  check((await say(VIEWER, "What did we say?", { thread_id: thread })).status === 404, "a member cannot post into another member's thread");
  check((await rest(VIEWER, `core_messages?thread_id=eq.${thread}&select=id`)).body?.length === 0, "a member cannot read another member's conversation");
  check((await call(null, { action: "core_message", portfolio_id: PID, message: "hi" })).status === 401, "the anonymous key is not a session");

  // ---- memory
  const remember = await say(FOUNDER, "Remember that Learnora pricing is reviewed in January.", { thread_id: thread });
  const memory = await rest(FOUNDER, "corporate_memory?select=title,source_type,sensitivity");
  check(remember.body.message?.answered_from === "records" && memory.body?.length === 1 && memory.body[0].source_type === "founder", "a spoken instruction to remember is stored as the founder's", [remember.body.message, memory.body]);
  const refused = await say(VIEWER, "Remember that viewers can write.");
  check(refused.body.message?.answered_from === "refused" && (await rest(FOUNDER, "corporate_memory?select=id")).body?.length === 1, "a viewer is told it was not stored", refused.body.message);

  // ---- work and approval
  const coordinate = await say(FOUNDER, "Coordinate the technical team and prepare a fix for VYBE.", { thread_id: thread });
  const proposals = coordinate.body.message?.proposed_actions ?? [];
  const index = proposals.findIndex((p) => p.kind === "action_item" || p.kind === "intercompany");
  check(index >= 0, "coordination produces a proposal, not an execution", proposals);
  const before = (await rest(FOUNDER, "action_items?select=id")).body?.length;
  check(before === 0, "nothing is created until the founder asks", before);
  const byViewer = await call(VIEWER, { action: "core_create_task", portfolio_id: PID, message_id: coordinate.body.message.id, index });
  check(byViewer.status === 404, "a viewer cannot turn the founder's proposal into work", byViewer);
  const task = await call(FOUNDER, { action: "core_create_task", portfolio_id: PID, message_id: coordinate.body.message.id, index });
  check(task.status === 200 && task.body.action_item_id, "the founder turns the proposal into a boardroom task", task);
  const item = (await rest(FOUNDER, `action_items?id=eq.${task.body.action_item_id}&select=status,authority_level`)).body?.[0];
  check(item && item.status !== "completed", "the new task is not reported as done", item);

  // An open infrastructure alert, raised as the server raises it, gives Noctra something to help with.
  const vybeId = (await rest(FOUNDER, "group_subsidiaries?code=eq.vybe&select=id")).body[0].id;
  await must(rest(null, "core_alerts", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ portfolio_id: PID, subsidiary_id: vybeId, dedup_key: "e2e:vybe", category: "infrastructure", severity: "warning", title: "VYBE test alert", what_happened: "Raised by the end-to-end test.", why_it_matters: "Test.", recommended_response: "Test." }) }));
  const help = await say(FOUNDER, "Can Noctra Hours help VYBE with its technical problem?", { thread_id: thread });
  const l3 = help.body.message?.proposed_actions?.findIndex((p) => p.authority_level >= 3) ?? -1;
  if (l3 >= 0) {
    const sensitive = await call(FOUNDER, { action: "core_create_task", portfolio_id: PID, message_id: help.body.message.id, index: l3 });
    const row = (await rest(FOUNDER, `action_items?id=eq.${sensitive.body.action_item_id}&select=status`)).body?.[0];
    check(sensitive.body.needs_approval === true && /approv/.test(row?.status ?? ""), "work between subsidiaries waits for approval", [sensitive.body, row]);
  } else check(false, "work between subsidiaries is proposed at level 3", help.body.message?.proposed_actions);

  // ---- monitoring (one real request to the live Noctra Hours site)
  const subs = (await rest(FOUNDER, "group_subsidiaries?select=id,code")).body;
  const noctra = subs.find((s) => s.code === "noctra").id;
  await must(rest(FOUNDER, `group_subsidiaries?id=eq.${noctra}`, { method: "PATCH", body: JSON.stringify({ monitoring_enabled: true }) }));
  check((await call(VIEWER, { action: "core_probe", portfolio_id: PID })).status === 403, "a viewer cannot run checks");
  const probe = await call(FOUNDER, { action: "core_probe", portfolio_id: PID });
  const result = probe.body.results?.[0];
  check(result?.recorded === true, "a health check is made and recorded", probe);
  console.log(`      (observed from this machine: noctra ${result?.outcome}, HTTP ${result?.http_status}, ${result?.latency_ms} ms)`);

  // ---- scheduled cycle
  check((await call(null, { action: "core_cycle" }, { "x-orion-cron": "wrong".repeat(8) })).status === 401, "the scheduled cycle rejects a wrong secret");
  const cycle = await call(null, { action: "core_cycle" }, { "x-orion-cron": CRON });
  check(cycle.status === 200 && cycle.body.portfolios === 1, "the scheduled cycle runs with its secret", cycle);
  const vaultCron = "vault-held-schedule-secret-".padEnd(64, "0");
  check((await call(null, { action: "core_cycle" }, { "x-orion-cron": vaultCron })).status === 200, "the scheduled cycle accepts the secret held in the database vault");

  // ---- push keys the server makes for itself
  const pushKey = (await call(FOUNDER, { action: "core_capabilities", portfolio_id: PID })).body.push_public_key;
  const pushKey2 = (await call(FOUNDER, { action: "core_capabilities", portfolio_id: PID })).body.push_public_key;
  check(typeof pushKey === "string" && pushKey.length >= 80 && pushKey === pushKey2, "push keys are generated once and then reused", { pushKey, pushKey2 });

  // ---- phone
  const contact = { p_portfolio_id: PID, p_phone: "+27820000000", p_pin: "482913", p_quiet_start: 0, p_quiet_end: 0 };
  check((await rest(VIEWER, "rpc/rigel_save_contact", { method: "POST", body: JSON.stringify(contact) })).status >= 400, "a viewer cannot register a phone");
  check((await rest(FOUNDER, "rpc/rigel_save_contact", { method: "POST", body: JSON.stringify(contact) })).status < 300, "the founder registers a phone and PIN");
  check((await rest(FOUNDER, "core_contacts?select=pin_hash")).status >= 400, "the PIN hash cannot be read back");
  check((await rest(VIEWER, "core_contacts?select=phone")).body?.length === 0, "nobody else sees the number");
  await startFunction({}, "rigel-phone", 8001);
  const me = await call(FOUNDER, { action: "core_call_me", portfolio_id: PID });
  const placed = outside.calls.at(-1);
  check(me.status === 200 && placed?.form.To === "+27820000000" && placed.form.Url.startsWith(`${PHONE}?call=${me.body.call_id}`) && placed.auth.startsWith("Basic "), "'call me' places a call to the founder", [me, placed]);
  check((await call(VIEWER, { action: "core_call_me", portfolio_id: PID })).status === 403, "a viewer cannot make Rigel ring anyone");
  const testCall = `?call=${me.body.call_id}`;
  check((await ring(`${testCall}&step=intro`, {}, { sign: false })).status === 403, "a forged webhook is refused");
  const intro = await ring(`${testCall}&step=intro`);
  check(/PIN/.test(intro.xml) && !/alert|approv/i.test(intro.xml), "the call says nothing about the business before the PIN", intro.xml);
  check(/Call again|enter your PIN/i.test((await ring(`${testCall}&step=ask`, { SpeechResult: "What needs my attention?" })).xml), "questions are refused before the PIN");
  check(/not correct/.test((await ring(`${testCall}&step=pin`, { Digits: "000000" })).xml), "a wrong PIN is rejected");
  check(/What would you like to know/.test((await ring(`${testCall}&step=pin`, { Digits: "482913" })).xml), "the right PIN opens the line");
  const spoken = await ring(`${testCall}&step=ask`, { SpeechResult: "Give me today's executive briefing." });
  check(/<Say[^>]*>[^<]{20,}/.test(spoken.xml) && /Anything else/.test(spoken.xml), "a spoken question is answered from the core", spoken.xml);
  await ring(`${testCall}&step=status`, { CallStatus: "completed" });
  check((await rest(FOUNDER, `core_calls?id=eq.${me.body.call_id}&select=status,pin_verified`)).body?.[0]?.status === "completed", "the call is recorded as completed");

  const waiting = (await rest(FOUNDER, "approval_requests?status=eq.pending&authority_level=eq.3&select=id,subject_id")).body;
  check(waiting?.length >= 1, "approvals are waiting", waiting);
  const before3 = outside.calls.length;
  await call(null, { action: "core_cycle" }, { "x-orion-cron": CRON });
  const approvalCall = (await rest(FOUNDER, "core_calls?reason=eq.approval&select=id,subject_id,status")).body?.[0];
  check(outside.calls.length === before3 + 1 && waiting.some((w) => w.id === approvalCall?.subject_id), "the cycle rings about the waiting approval", [outside.calls.length - before3, approvalCall]);
  await call(null, { action: "core_cycle" }, { "x-orion-cron": CRON });
  check((await rest(FOUNDER, "core_calls?reason=eq.approval&select=id")).body?.length === 1, "it does not ring twice in a row");
  const ac = `?call=${approvalCall.id}`;
  const target = waiting.find((w) => w.id === approvalCall.subject_id);
  await ring(`${ac}&step=intro`);
  check(/call again/i.test((await ring(`${ac}&step=decide`, { Digits: "1" })).xml), "pressing 1 without the PIN approves nothing");
  const menu = await ring(`${ac}&step=pin`, { Digits: "482913" });
  check(/Press 1 to approve, 2 to reject/.test(menu.xml), "the approval is read out after the PIN", menu.xml);
  check(/Approved and recorded/.test((await ring(`${ac}&step=decide`, { Digits: "1" })).xml), "pressing 1 approves");
  const decided = (await rest(FOUNDER, `approval_requests?id=eq.${target.id}&select=status,decided_by,decision_note`)).body?.[0];
  const approvedItem = (await rest(FOUNDER, `action_items?id=eq.${target.subject_id}&select=id,status`)).body?.[0];
  check(decided?.status === "approved" && decided.decided_by === FOUNDER && /phone/.test(decided.decision_note) && approvedItem?.status === "assigned", "the decision is recorded as the founder's, by phone", [decided, approvedItem]);
  check(/already been decided/.test((await ring(`${ac}&step=decide`, { Digits: "2" })).xml), "a decision cannot be changed by pressing again");

  const inbound = await ring("", { From: "+19999999999", CallSid: "CAin" });
  check(/not registered/.test(inbound.xml), "an unknown caller is turned away");
  const mine = await ring("", { From: "+27820000000", CallSid: "CAin2" });
  const lockCall = /call=([0-9a-f-]{36})/.exec(mine.xml)?.[1];
  check(Boolean(lockCall), "the founder can ring Rigel", mine.xml);
  let locked = "";
  for (const pin of ["111111", "222222", "333333", "482913"]) locked = (await ring(`?call=${lockCall}&step=pin`, { Digits: pin })).xml;
  check(/locked/.test(locked), "three wrong PINs lock the line", locked);

  // ---- deployments and subsidiary reports
  const refresh = await call(FOUNDER, { action: "core_refresh", portfolio_id: PID });
  check(refresh.body.deployments?.checked >= 7 && refresh.body.reports?.checked === 1, "build states and a subsidiary report are fetched", refresh.body);
  const report = (await rest(FOUNDER, "core_subsidiary_reports?select=metrics")).body?.[0];
  check(report?.metrics.length === 2 && report.metrics[1].value === 3, "only well-formed metrics are stored", report);
  const open = () => rest(FOUNDER, "core_alerts?status=eq.open&select=dedup_key").then((r) => r.body.map((a) => a.dedup_key));
  const raised = await open();
  check(raised.includes("deploy:noctra") && raised.includes("report:noctra:queue"), "a failing build and a reported issue raise alerts", raised);
  outside.runs = "success"; outside.issuesReported = [];
  await call(FOUNDER, { action: "core_refresh", portfolio_id: PID });
  const after = await open();
  check(!after.includes("deploy:noctra") && !after.includes("report:noctra:queue"), "they resolve themselves once fixed", after);

  // ---- logs
  const logAlert = () => rest(FOUNDER, "core_alerts?dedup_key=eq.logs:vybe&select=status,severity,what_happened").then((r) => r.body[0]);
  outside.logs = 60;
  await call(FOUNDER, { action: "core_refresh", portfolio_id: PID });
  const bad = await logAlert();
  check(bad?.status === "open" && bad.severity === "critical" && /60 server errors/.test(bad.what_happened) && !/secret/.test(bad.what_happened), "server errors in the logs raise an alert without query strings", bad);
  outside.logs = 0;
  await call(FOUNDER, { action: "core_refresh", portfolio_id: PID });
  check((await logAlert())?.status !== "open", "the log alert clears when the errors stop");

  // ---- calendar
  const events = (await rest(FOUNDER, "core_calendar_events?select=title,starts_at&order=starts_at")).body;
  check(events.some((e) => e.title === "Investor call") && events.filter((e) => e.title === "Daily standup").length >= 7, "the calendar is read, including repeating events", events);
  check((await rest(VIEWER, "core_calendar_events?select=title")).body?.length === 0, "nobody else sees the founder's calendar");
  const diary = await say(FOUNDER, "Give me today's executive briefing.");
  check(/Investor call/.test(diary.body.message?.content ?? ""), "the briefing includes the founder's calendar", diary.body.message?.content);
  const takings = await say(FOUNDER, "What is our revenue?");
  check(/ZAR 1[\s\u00a0,]?250/.test(takings.body.message?.content ?? "") && /not bank/.test(takings.body.message?.content ?? ""), "sales a company reported are quoted and labelled", takings.body.message?.content);

  // ---- email
  await rest(FOUNDER, "core_emails", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ portfolio_id: PID, to_address: "partner@example.test", subject: "Hello", body: "A draft." }) });
  const draft = (await rest(FOUNDER, "core_emails?select=id,status")).body?.[0];
  check(draft?.status === "draft" && outside.mails.length === 0, "writing an email sends nothing");
  check((await rest(FOUNDER, `core_emails?id=eq.${draft.id}`, { method: "PATCH", body: JSON.stringify({ status: "sent" }) })).status >= 400, "a draft cannot be marked sent from the browser");
  check((await call(VIEWER, { action: "core_send_email", portfolio_id: PID, email_id: draft.id })).status === 403, "only the owner can send");
  const sends = await Promise.all([1, 2].map(() => call(FOUNDER, { action: "core_send_email", portfolio_id: PID, email_id: draft.id })));
  check(sends.filter((r) => r.status === 200).length === 1 && outside.mails.length === 1 && outside.mails[0].to[0] === "partner@example.test", "two presses of Send deliver one email", [sends, outside.mails]);
  await rest(FOUNDER, "core_email_prefs", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ portfolio_id: PID, enabled: true }) });
  await must(rest(null, "notifications", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ portfolio_id: PID, user_id: FOUNDER, kind: "core_alert", title: "Test alert", body: "Detail." }) }));
  const mailsBefore = outside.mails.length;
  await call(null, { action: "core_cycle" }, { "x-orion-cron": CRON });
  await call(null, { action: "core_cycle" }, { "x-orion-cron": CRON });
  const alertsMailed = outside.mails.slice(mailsBefore).filter((m) => m.subject === "Rigel: Test alert");
  check(alertsMailed.length === 1 && alertsMailed[0].to[0] === "founder@example.test", "an alert is emailed to its owner once", outside.mails.slice(mailsBefore).map((m) => m.subject));

  // ---- execution
  check((await call(VIEWER, { action: "core_create_issue", portfolio_id: PID, action_item_id: approvedItem.id })).status === 403, "a viewer cannot execute anything");
  const issue = await call(FOUNDER, { action: "core_create_issue", portfolio_id: PID, action_item_id: approvedItem.id });
  check(issue.status === 200 && issue.body.status === "completed" && outside.issues.length === 1, "an approved action becomes a GitHub issue", issue);
  check((await call(FOUNDER, { action: "core_create_issue", portfolio_id: PID, action_item_id: approvedItem.id })).status === 409 && outside.issues.length === 1, "it is not created twice");
  check((await rest(FOUNDER, "core_executions?select=status,result_url")).body?.[0]?.result_url === "https://github.test/issues/1", "the result is recorded");

  // ---- suspend
  check((await call(VIEWER, { action: "core_suspend_agents", portfolio_id: PID })).status === 403, "a viewer cannot suspend agents");
  const stop = await call(FOUNDER, { action: "core_suspend_agents", portfolio_id: PID });
  check(stop.status === 200 && stop.body.suspended > 0, "the founder suspends every agent", stop);
  check((await rest(FOUNDER, `executive_agents?portfolio_id=eq.${PID}&availability=eq.available&select=id`)).body?.length === 0, "no agent is left available");

  // ---- model path, with the stand-in provider
  fn.kill(); await new Promise((r) => fn.once("exit", r));
  const price = { input_per_mtok: 1, output_per_mtok: 1 }; // the names docs/boardroom/OPERATIONS.md gives
  fn = await startFunction({ ANTHROPIC_API_KEY: "stand-in", ANTHROPIC_BASE_URL: "http://127.0.0.1:54323", BOARDROOM_MODEL_ROUTINE: "stand-in", BOARDROOM_MODEL_STANDARD: "stand-in", BOARDROOM_MODEL_COMPLEX: "stand-in", BOARDROOM_PRICING_JSON: JSON.stringify({ "stand-in": price }) });
  const noBudget = await say(FOUNDER, "Research opportunities for Orion's expansion.");
  check(noBudget.body.message?.answered_from === "refused" && model.calls.length === 0, "with no AI budget the provider is never called", [noBudget.body.message, model.calls.length]);
  await must(rest(null, `ai_budgets?portfolio_id=eq.${PID}`, { method: "PATCH", body: JSON.stringify({ monthly_cap_usd: 5 }) }));
  const analysed = await say(FOUNDER, "Research opportunities for Orion's expansion.");
  const m = analysed.body.message;
  check(m?.answered_from === "model" && m.content === "Stand-in analysis.", "a model answer goes through the budget and ledger", [m?.answered_from, m?.uncertainties, model.calls.length]);
  check(!m?.evidence?.some((e) => e.id === "alert:not-real"), "evidence the model invented is dropped", m?.evidence);
  check(m?.proposed_actions?.some((p) => p.authority_level >= 3) && !m.proposed_actions.some((p) => /deploy/i.test(p.description) && p.authority_level < 3), "a deploy the model calls low-risk is raised to approval", m?.proposed_actions);
  const run = (await rest(FOUNDER, `agent_model_runs?context_type=eq.core&status=eq.succeeded&select=id,cost_usd`)).body;
  check(run?.length === 1, "the run is in the ledger", run);
  model.mode = "error";
  const failed = await say(FOUNDER, "Research opportunities for Orion's expansion.");
  check(failed.body.message?.answered_from === "failed" && /records only/i.test(JSON.stringify(failed.body.message.uncertainties)), "a provider failure falls back to records and says so", failed.body.message);
  const reserved = (await rest(null, `ai_budgets?portfolio_id=eq.${PID}&select=reserved_usd`)).body?.[0];
  check(Number(reserved?.reserved_usd) === 0, "no budget is left reserved", reserved);
  for (let i = 0; i < 5; i++) await say(FOUNDER, "Research opportunities for Orion's expansion.");
  const callsBefore = model.calls.length;
  const paused = await say(FOUNDER, "Research opportunities for Orion's expansion.");
  check(model.calls.length === callsBefore && /paused/i.test(JSON.stringify(paused.body.message?.uncertainties)), "after repeated failures the provider is left alone", paused.body.message?.uncertainties);

  // ---- load: a burst is answered quickly and capped
  const started = Date.now();
  const burst = await Promise.all(Array.from({ length: 60 }, () => say(FOUNDER, "Good morning")));
  const statuses = burst.reduce((n, r) => ({ ...n, [r.status]: (n[r.status] ?? 0) + 1 }), {});
  console.log(`      (60 concurrent messages in ${Date.now() - started} ms: ${JSON.stringify(statuses)})`);
  check(!burst.some((r) => r.status >= 500) && (statuses[429] ?? 0) >= 30, "a burst causes no server errors and no more than the limit gets through", statuses);
}

try { await main(); } catch (e) { failures++; console.log("FAIL: harness stopped:", e.message); }
const logs = children.map((c) => c.log).join("\n");
if (failures) console.log(logs.split("\n").slice(-30).join("\n"));
for (const c of children) c.kill();
gateway.close(); provider.close(); services.close();
console.log(`${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
