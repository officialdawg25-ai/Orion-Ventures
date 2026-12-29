// Intent routing for the Orion intelligence core.
// Runtime-neutral (no Deno or browser globals): used by the edge function and by Vitest.
//
// The router is deterministic on purpose. It decides which records to read, which executives
// own the question and whether a model is needed, so the core still works, and stays
// predictable, when no model gateway is configured.

export type Intent =
  | "greeting" | "briefing" | "situation" | "technical" | "financial" | "legal" | "research"
  | "communications" | "operations" | "coordinate" | "approvals" | "alerts" | "capability"
  | "remember" | "recall" | "stop" | "general";

export type SubsidiaryRef = { code: string; name: string; aliases: string[]; is_holding?: boolean };

export type Focus = { subsidiaries?: string[]; intent?: Intent; alert_id?: string };

export type Route = {
  intent: Intent;
  /** Intents beyond the first that the question also touches; their owners collaborate. */
  secondary: Intent[];
  /** Subsidiary codes the question is about; empty means the whole group. */
  subsidiaries: string[];
  /** Executive role keys that own the answer, first one leads. */
  roles: string[];
  usedFocus: boolean;
  /** For "remember that …": the text to store. */
  memoryText: string | null;
  /** True when a good answer needs analysis beyond the records (model gateway). */
  needsModel: boolean;
};

const RULES: { intent: Intent; re: RegExp }[] = [
  { intent: "stop", re: /^(please\s+)?(stop|cancel|halt|abort)\b|\b(stop|suspend|pause|halt)\s+(all\s+)?(the\s+)?(agents?|executives?|everything|work)\b/ },
  { intent: "remember", re: /^(please\s+)?(remember|note|record|log)\s+(that\s+)?/ },
  { intent: "briefing", re: /\b(briefing|brief me|what (requires|needs) my attention|what should i know|morning report|daily report|weekly report|monthly report)\b/ },
  { intent: "approvals", re: /\b(approvals?|approve|sign[- ]off|waiting (on|for) me)\b/ },
  { intent: "capability", re: /\bcan\s+([a-z.']+\s+){0,3}(help|assist|support|solve|fix|handle)\b|\bwho can\b|\bcapabilit/ },
  { intent: "coordinate", re: /\b(coordinate|assign|delegate|prepare (a |the )?fix|fix (it|this|that)|create (a )?task|schedule (a )?meeting|set up (a )?meeting|arrange|organi[sz]e (a )?meeting|get (the )?team)\b/ },
  { intent: "technical", re: /\b(technical|technology|infrastructure|servers?|downtime|outage|offline|deploy(ment)?s?|database|api|latency|slow|health|incident|bugs?|errors?|security|ssl|certificate|uptime|crash(es|ed)?|is (it )?down|warning)\b/ },
  { intent: "financial", re: /\b(financ\w*|revenue|cash ?flow|cash|expenses?|budgets?|profit\w*|costs?|money|forecast\w*|invoices?|margins?|spend\w*)\b/ },
  { intent: "legal", re: /\b(legal|contracts?|complian\w*|popia|gdpr|polic(y|ies)|regulat\w*|terms|liabilit\w*|lawyer)\b/ },
  { intent: "research", re: /\b(research|markets?|competitors?|competition|opportunit\w*|expansion|expand|industry|trends?|strateg\w*|recommendation|next quarter)\b/ },
  { intent: "communications", re: /\b(emails?|draft|letter|reply to|announce\w*|communicat\w*|press release|newsletter|correspondence|meeting prep\w*|follow[- ]ups?)\b/ },
  { intent: "recall", re: /\b(what do (you|we) know|what did we (decide|agree)|remind me|recall|what have we (decided|recorded))\b/ },
  { intent: "situation", re: /\b(overview|status|how (is|are)|what('s| is) happening|position|perform\w*|doing|update me|summary)\b/ },
  { intent: "operations", re: /\b(operations?|operational|bottlenecks?|workflows?|tasks?|progress|projects?|blocked|overdue|deadlines?)\b/ },
  { intent: "alerts", re: /\b(alerts?|risks?|problems?|issues?|threats?|concerns?)\b/ },
];

const ROLES: Partial<Record<Intent, string[]>> = {
  greeting: ["orion.group_ceo"],
  briefing: ["orion.group_ceo", "orion.group_coo"],
  situation: ["orion.group_ceo", "orion.group_coo"],
  technical: ["orion.group_cto"],
  financial: ["orion.group_cfo"],
  legal: ["orion.group_risk"],
  research: ["orion.group_intelligence", "orion.group_strategy"],
  communications: ["orion.group_comms"],
  operations: ["orion.group_coo"],
  coordinate: ["orion.group_coo"],
  approvals: ["orion.group_coo"],
  alerts: ["orion.group_risk", "orion.group_cto"],
  capability: ["orion.group_coo"],
  recall: ["orion.group_ceo"],
};

// Answers these intents can be built entirely from records; the model only improves the wording.
const RECORD_INTENTS = new Set<Intent>(["greeting", "briefing", "situation", "approvals", "alerts", "remember", "recall", "stop", "operations", "capability", "financial"]);

const GROUP_WORDS = /\b(across (the )?(group|orion|ecosystem|portfolio|businesses|companies)|ecosystem|all (the )?(subsidiaries|companies|businesses)|every (subsidiary|company|business)|the group|whole group|orion ventures|orion's)\b/;
const ANAPHORA = /\b(it|its|it's|that|this|them|they|their|there|the (warning|issue|problem|incident|alert|fix|team))\b|^(and|also|what about|how about)\b/;

export function normalise(text: string): string {
  return text.toLowerCase()
    .replace(/j\.?\s?a\.?\s?r\.?\s?v\.?\s?i\.?\s?s\.?/g, " ") // the assistant's name is an address, not content
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[,.\s]+/, "");
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function findSubsidiaries(text: string, subsidiaries: SubsidiaryRef[]): string[] {
  const found: string[] = [];
  for (const s of subsidiaries) {
    const names = [s.name, ...s.aliases].map((n) => n.toLowerCase()).filter((n) => n.length >= 3);
    if (names.some((n) => new RegExp(`(^|[^a-z0-9])${escape(n)}('s)?($|[^a-z0-9])`).test(text))) found.push(s.code);
  }
  return found;
}

export function route(message: string, subsidiaries: SubsidiaryRef[], focus: Focus = {}): Route {
  const text = normalise(message);
  const matched = RULES.filter((r) => r.re.test(text)).map((r) => r.intent);
  const words = text.split(" ").filter(Boolean);

  let intent: Intent = matched[0] ?? "general";
  if (/^(good (morning|afternoon|evening|day)|hello|hi|hey|morning|evening)\b/.test(text) && words.length <= 6 && matched.length === 0) {
    intent = "greeting";
  }

  let memoryText: string | null = null;
  if (intent === "remember") {
    memoryText = message.replace(/^[\s,]*(j\.?a\.?r\.?v\.?i\.?s\.?[,\s]*)?(please\s+)?(remember|note|record|log)\s+(that\s+)?/i, "").trim() || null;
    if (!memoryText) intent = "general";
  }

  let codes = findSubsidiaries(text, subsidiaries);
  const holding = subsidiaries.find((s) => s.is_holding)?.code;
  // "Orion" on its own usually means the group as a whole, not the holding company's own app.
  const groupWide = GROUP_WORDS.test(text) || (codes.length === 1 && codes[0] === holding && !/\b(orion('s)? (app|site|website|application|database|deployment|worker))\b/.test(text));
  if (groupWide) codes = [];

  let usedFocus = false;
  if (!codes.length && !groupWide && ANAPHORA.test(text) && focus.subsidiaries?.length) {
    codes = [...focus.subsidiaries];
    usedFocus = true;
  }
  if (intent === "general" && focus.intent && ANAPHORA.test(text)) {
    intent = focus.intent;
    usedFocus = true;
  }

  const secondary = [...new Set(matched.filter((m) => m !== intent && m in ROLES))];
  const roles = [...new Set([...(ROLES[intent] ?? ["orion.group_ceo"]), ...secondary.flatMap((m) => ROLES[m] ?? [])])].slice(0, 4);

  return {
    intent, secondary, subsidiaries: codes, roles, usedFocus, memoryText,
    needsModel: !RECORD_INTENTS.has(intent) || secondary.some((m) => !RECORD_INTENTS.has(m)),
  };
}

/** Words that make a proposed action sensitive: it then needs the founder's explicit approval (L3+). */
export const SENSITIVE = /\b(deploy\w*|production|payments?|pay|transfer|refund|contracts?|sign|legal commitment|permissions?|access rights?|delete|drop|destroy|irreversible|ownership|director|shares?|dns|credentials?|secrets?|security settings?)\b/i;
