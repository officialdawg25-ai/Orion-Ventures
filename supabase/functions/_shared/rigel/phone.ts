// Twilio voice: request signing, TwiML and outbound calls. Runtime-neutral (Web Crypto and fetch).

export type TwilioConfig = { accountSid: string; authToken: string; from: string; apiBase: string; webhookUrl: string };

export function twilioConfig(env: (k: string) => string | undefined): { config: TwilioConfig | null; missing: string[] } {
  const names = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER", "RIGEL_PHONE_URL"];
  const missing = names.filter((n) => !env(n));
  if (missing.length) return { config: null, missing };
  return {
    config: {
      accountSid: env("TWILIO_ACCOUNT_SID")!, authToken: env("TWILIO_AUTH_TOKEN")!, from: env("TWILIO_FROM_NUMBER")!,
      apiBase: env("TWILIO_API_BASE") || "https://api.twilio.com", webhookUrl: env("RIGEL_PHONE_URL")!,
    },
    missing,
  };
}

/** Twilio's request signature: HMAC-SHA1 over the full URL followed by the sorted form fields. */
export async function twilioSignature(authToken: string, url: string, params: Record<string, string>): Promise<string> {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(authToken), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  return btoa(String.fromCharCode(...mac));
}

export function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]!));
/** Plain speech: no markdown, bounded so one answer cannot run for minutes. */
export const speakable = (s: string, max = 900) => s.replace(/[*_`#]/g, "").replace(/\s+/g, " ").trim().slice(0, max);

export const say = (text: string, language = "en-GB") => `<Say language="${xml(language)}">${xml(speakable(text))}</Say>`;
export const gatherDigits = (action: string, prompt: string, opts: { numDigits?: number; finishOnKey?: string } = {}) =>
  `<Gather input="dtmf" action="${xml(action)}" method="POST" timeout="8"${opts.numDigits ? ` numDigits="${opts.numDigits}"` : ""}${opts.finishOnKey ? ` finishOnKey="${xml(opts.finishOnKey)}"` : ""}>${say(prompt)}</Gather>`;
export const gatherSpeech = (action: string, prompt: string) =>
  `<Gather input="speech dtmf" action="${xml(action)}" method="POST" timeout="6" speechTimeout="auto" numDigits="1">${say(prompt)}</Gather>`;
export const twiml = (...parts: string[]) => `<?xml version="1.0" encoding="UTF-8"?><Response>${parts.join("")}</Response>`;
export const hangup = "<Hangup/>";

export async function placeCall(cfg: TwilioConfig, to: string, callId: string, fetchFn: typeof fetch = fetch): Promise<{ sid: string } | { error: string }> {
  const form = new URLSearchParams({
    To: to, From: cfg.from, Url: `${cfg.webhookUrl}?call=${callId}&step=intro`, Method: "POST",
    StatusCallback: `${cfg.webhookUrl}?call=${callId}&step=status`, StatusCallbackMethod: "POST", Timeout: "30",
  });
  try {
    const res = await fetchFn(`${cfg.apiBase}/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Calls.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${cfg.accountSid}:${cfg.authToken}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(), signal: AbortSignal.timeout(10000),
    });
    const body = await res.json().catch(() => ({})) as { sid?: string; message?: string };
    if (!res.ok || !body.sid) return { error: `provider ${res.status}: ${String(body.message ?? "no call id").slice(0, 200)}` };
    return { sid: body.sid };
  } catch (e) {
    return { error: String((e as Error)?.message ?? e).slice(0, 200) };
  }
}
