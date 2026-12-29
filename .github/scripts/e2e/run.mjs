// End-to-end tests of the intelligence core: real migrations in Postgres, served by a real PostgREST,
// called by the real boardroom edge function running under Deno.
// Stand-ins: the auth endpoint (/auth/v1/user) and the model provider. No model is verified here.
// Needs: an empty Postgres prepared by test-e2e-core.sh, `postgrest` and `deno` on PATH (or POSTGREST_BIN).
import { spawn } from "node:child_process";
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
const startFunction = async (extra = {}) => {
  const c = start("deno", ["run", "--no-config", "--node-modules-dir=none", "--allow-net", "--allow-env", "--allow-read", path.join(root, "supabase/functions/boardroom/index.ts")], {
    SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, ORION_CORE_CRON_SECRET: CRON,
    NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", ANTHROPIC_API_KEY: "", ...extra,
  });
  await until(FN, "edge function", c);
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
  const pg = start(process.env.POSTGREST_BIN ?? "postgrest", [], {
    PGRST_DB_URI: `postgres://authenticator:authenticator@${PGHOST.startsWith("/") ? "" : PGHOST}:${PGPORT}/postgres${PGHOST.startsWith("/") ? `?host=${PGHOST}` : ""}`,
    PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: "54322",
  });
  await until("http://127.0.0.1:54322/", "PostgREST", pg);
  let fn = await startFunction();

  await must(rest(FOUNDER, "portfolios", { method: "POST", headers: { prefer: "return=minimal" }, body: JSON.stringify({ id: PID, name: "Orion Ventures", created_by: FOUNDER }) }));
  await must(rest(FOUNDER, "rpc/boardroom_install_group", { method: "POST", body: JSON.stringify({ p_portfolio_id: PID }) }));
  check((await must(rest(FOUNDER, "rpc/core_install", { method: "POST", body: JSON.stringify({ p_portfolio_id: PID }) }))) === 8, "the founder installs the core through the API");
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
}

try { await main(); } catch (e) { failures++; console.log("FAIL: harness stopped:", e.message); }
const logs = children.map((c) => c.log).join("\n");
if (failures) console.log(logs.split("\n").slice(-30).join("\n"));
for (const c of children) c.kill();
gateway.close(); provider.close();
console.log(`${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
