// RIGEL's phone line (Twilio voice webhooks). Deployed with verify_jwt = false: Twilio cannot send a
// Supabase token, so every request is authenticated by Twilio's signature, and nothing about the
// business is said until the person on the line enters their PIN.
//
// Steps: intro → pin → menu (decide an approval | acknowledge an alert | ask questions) → status.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.57.0";
import { gatherDigits, gatherSpeech, hangup, sameText, say, twilioConfig, twilioSignature, twiml } from "../_shared/rigel/phone.ts";
import { handleCore } from "../boardroom/core.ts";
import { anthropicClient, ledgerFor, loadModelConfig } from "../boardroom/runtime.ts";
import { env } from "../_shared/rigel/settings.ts";
import { trusted } from "../_shared/rigel/trust.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Call = { id: string; portfolio_id: string; user_id: string; reason: string; subject_id: string | null; status: string; pin_verified: boolean; outcome: string; created_at: string; direction: string };

const xmlReply = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/xml; charset=utf-8" } });
const bye = (text: string) => xmlReply(twiml(say(text), hangup));

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("method_not_allowed", { status: 405 });
  const { config } = twilioConfig(env);
  const url = env("SUPABASE_URL"), service = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!config || !url || !service) return new Response("not_configured", { status: 503 });

  const query = new URL(req.url).search;
  const params = Object.fromEntries(new URLSearchParams(await req.text()));
  const expected = await twilioSignature(config.authToken, config.webhookUrl + query, params);
  if (!sameText(expected, req.headers.get("x-twilio-signature") ?? "")) return new Response("forbidden", { status: 403 });

  const admin = createClient(url, service, { auth: { persistSession: false } });
  const q = new URLSearchParams(query);
  const step = q.get("step") ?? "inbound";
  const here = (s: string, id: string) => `${config.webhookUrl}?call=${id}&step=${s}`;
  const askPin = (id: string, opening: string) => xmlReply(twiml(gatherDigits(here("pin", id), `${opening} Enter your PIN, then press hash.`, { finishOnKey: "#" }), say("No PIN received. Goodbye."), hangup));

  if (step === "inbound") {
    const { data: contacts } = await admin.from("core_contacts").select("portfolio_id, user_id").eq("phone", params.From ?? "").limit(20);
    // Someone else registering the same number must not capture the call.
    let who: NonNullable<typeof contacts>[number] | undefined;
    for (const c of contacts ?? []) if (await trusted(admin, c.portfolio_id as string)) { who = c; break; }
    if (!who) return bye("This number is not registered. Goodbye.");
    const { data: call } = await admin.from("core_calls").insert({ portfolio_id: who.portfolio_id, user_id: who.user_id, direction: "inbound", reason: "inbound", status: "answered", provider_sid: params.CallSid ?? null }).select("id").single();
    if (!call) return bye("I could not start the call. Goodbye.");
    return askPin(call.id as string, "Rigel, Orion Ventures.");
  }

  const id = q.get("call") ?? "";
  if (!UUID.test(id)) return new Response("bad_request", { status: 400 });
  const { data } = await admin.from("core_calls").select("*").eq("id", id).maybeSingle();
  const call = data as Call | null;
  if (!call) return new Response("not_found", { status: 404 });
  const touch = (patch: Record<string, unknown>) => admin.from("core_calls").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);

  if (step === "status") {
    const ended = params.CallStatus ?? "";
    // Only a call the founder actually got through counts; anything else may be retried.
    if (ended === "completed") await touch({ status: call.pin_verified ? "completed" : "no_answer" });
    else if (["no-answer", "busy", "canceled"].includes(ended)) await touch({ status: "no_answer" });
    else if (ended === "failed") await touch({ status: "failed" });
    return xmlReply(twiml());
  }
  if (Date.now() - Date.parse(call.created_at) > 30 * 60_000) return bye("This call has expired. Please open the app. Goodbye.");

  if (step === "intro") {
    await touch({ status: "answered" });
    return askPin(id, call.reason === "test" ? "This is Rigel, with the call you asked for." : "This is Rigel, Orion Ventures. Something needs your attention.");
  }
  if (step === "pin") {
    const { data: verdict } = await admin.rpc("rigel_check_pin", { p_portfolio_id: call.portfolio_id, p_user_id: call.user_id, p_pin: params.Digits ?? "" });
    if (verdict === "wrong") return askPin(id, "That PIN is not correct.");
    if (verdict !== "ok") return bye("The phone line is locked for this account. Please use the app. Goodbye.");
    await touch({ pin_verified: true });
    return menu(admin, call, here);
  }
  if (!call.pin_verified) return bye("Please call again and enter your PIN. Goodbye.");

  if (step === "decide") {
    if (params.Digits === "1" || params.Digits === "2") {
      const { data: result } = await admin.rpc("rigel_decide_by_phone", { p_call_id: id, p_approve: params.Digits === "1" });
      const spoken: Record<string, string> = {
        approved: "Approved and recorded.", rejected: "Rejected and recorded.", needs_app: "This one must be decided in the app.",
        no_longer_pending: "That request has already been decided.", expired: "This call has expired.",
      };
      return bye(`${spoken[String(result)] ?? "I could not record that. It is still pending."} Goodbye.`);
    }
    await touch({ outcome: "left pending" });
    return bye("Left pending. Goodbye.");
  }
  if (step === "alert" && params.Digits === "1") {
    const { error } = await admin.from("core_alerts").update({ status: "acknowledged" }).eq("id", call.subject_id).eq("portfolio_id", call.portfolio_id).eq("status", "open");
    await touch({ outcome: error ? "acknowledge failed" : "acknowledged" });
    return bye(error ? "I could not record that. Goodbye." : "Acknowledged. Goodbye.");
  }
  if (step === "alert" && params.Digits === "2") return menu(admin, call, here);

  if (step === "ask" || step === "alert") {
    if (params.Digits === "9") return bye("Goodbye.");
    const message = (params.SpeechResult ?? "").trim().slice(0, 1000);
    if (!message) return xmlReply(twiml(gatherSpeech(here("ask", id), "I did not catch that. Ask again, or press 9 to end."), say("Goodbye."), hangup));
    const answer = await ask(admin, call, message);
    return xmlReply(twiml(say(answer), gatherSpeech(here("ask", id), "Anything else? Or press 9 to end."), say("Goodbye."), hangup));
  }
  return bye("Goodbye.");
});

async function menu(admin: SupabaseClient, call: Call, here: (s: string, id: string) => string): Promise<Response> {
  if (call.reason === "approval") {
    const { data: r } = await admin.from("approval_requests").select("summary, authority_level, status").eq("id", call.subject_id).eq("portfolio_id", call.portfolio_id).maybeSingle();
    if (!r || r.status !== "pending") return bye("That request is no longer waiting. Goodbye.");
    if ((r.authority_level as number) >= 4) return bye(`There is a level 4 approval waiting: ${r.summary}. It can only be decided in the app. Goodbye.`);
    return xmlReply(twiml(say(`Approval needed. ${r.summary}`), gatherDigits(here("decide", call.id), "Press 1 to approve, 2 to reject, or 3 to leave it pending.", { numDigits: 1 }), say("No choice made. It is still pending. Goodbye."), hangup));
  }
  if (call.reason === "alert") {
    const { data: a } = await admin.from("core_alerts").select("title, what_happened, recommended_response, severity").eq("id", call.subject_id).eq("portfolio_id", call.portfolio_id).maybeSingle();
    if (!a) return bye("That alert no longer exists. Goodbye.");
    return xmlReply(twiml(say(`${a.severity} alert. ${a.title}. ${a.what_happened} Recommended response: ${a.recommended_response}`),
      gatherSpeech(here("alert", call.id), "Press 1 to acknowledge, 2 to hear it again, or ask me a question."), say("Goodbye."), hangup));
  }
  return xmlReply(twiml(gatherSpeech(here("ask", call.id), "Verified. What would you like to know?"), say("Goodbye."), hangup));
}

/** The same core as the app, so the same permissions, budget and ledger apply. */
async function ask(admin: SupabaseClient, call: Call, message: string): Promise<string> {
  const { config } = loadModelConfig();
  const requireRole = async (pid: string, roles: string[]) => {
    const { data } = await admin.from("portfolio_memberships").select("role").eq("portfolio_id", pid).eq("user_id", call.user_id).eq("status", "active").maybeSingle();
    return !!data && roles.includes(data.role as string);
  };
  const out = await handleCore("core_message", { portfolio_id: call.portfolio_id, message, channel: "voice" }, {
    // No signed-in client on a phone call: anything that needs the person's own rights (saving memory) is refused.
    admin, userClient: admin, userId: call.user_id, requireRole,
    // Twilio gives a webhook 15 seconds.
    config: config ? { ...config, callTimeoutMs: Math.min(config.callTimeoutMs, 9000), maxRetries: 0 } : null,
    model: anthropicClient, ledger: (pid: string) => ledgerFor(admin, pid),
  });
  const saved = out?.body.message as { spoken?: string; content?: string } | undefined;
  return saved?.spoken || saved?.content || "I could not answer that just now.";
}
