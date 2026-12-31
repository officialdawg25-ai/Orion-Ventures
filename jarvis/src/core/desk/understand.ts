// Understands what to show, from ordinary sentences and what is already on the desk. Works without the internet and without an AI model.
import { ALL, mentioned } from "./businesses";
import type { Act, Ask, Mode, Topic } from "./types";

export type Context = { businesses: string[]; topic: Topic; days: number; recent: string[]; investigating: Topic | null; asked: string[] };
export const emptyContext = (): Context => ({ businesses: [], topic: "overview", days: 30, recent: [], investigating: null, asked: [] });
export type DeskCommand =
  | { t: "show"; ask: Ask } | { t: "act"; do: Act; topic?: Topic } | { t: "explain"; topic?: Topic; difference?: boolean } | { t: "which"; topic?: Topic; worst?: boolean }
  | { t: "workspace"; ask: Ask & { mode: Mode } } | { t: "back" } | { t: "continue" } | { t: "export" } | { t: "refresh" } | { t: "repeat" } | { t: "offer"; no?: boolean } | { t: "cannot"; what: "map" | "screenshot" | "forecast" };

const TOPIC: [RegExp, Topic][] = [
  [/\b(?:dependenc(?:y|ies)|depends? on|rel(?:y|ies) on)\b/, "dependencies"], [/\bevidence\b|\bcontradict|^(?:show|open)(?: me)?(?: the)? (?:research|sources)$/, "research"], [/\b(?:operations|operational)\b/, "operations"], [/\b(?:corporate|company|group|orion) memory\b|^(?:show|open)(?: me)?(?: the| our)? memory$/, "memory"], [/\b(?:communications|emails?|calendar|meetings?)\b/, "communications"],
  [/\b(?:costs?|spend(?:ing)?|spent|expenditures?|expenses?|budgets?)\b/, "costs"], [/\b(?:revenues?|sales|income|money|profits?|financ\w+|earnings|turnover)\b/, "finance"], [/\b(?:users?|customers?|sign ?ups?|members|engagement|students|audience)\b/, "users"],
  [/\bagents?\b/, "agents"], [/\b(?:tasks?|approvals?|to ?dos?|pending)\b/, "tasks"], [/\b(?:data ?bases?|migrations?)\b/, "database"], [/\b(?:deploy(?:ment|ed|s)?s?|publish(?:ed)?|releases?|builds?)\b/, "deployment"], [/\b(?:architecture|diagrams?|structure|how (?:it|they) (?:is|are|was|were) (?:built|made))\b/, "architecture"],
  [/\b(?:errors?|issues?|problems?|alerts?|fail(?:ures?|ing|ed)?|incidents?|wrong|broken|faults?|bottlenecks?|needs? (?:me|attention|my attention))\b/, "errors"], [/\b(?:time ?lines?|milestones?|road ?map|history)\b/, "timeline"], [/\b(?:performance|speed|fast(?:er|est)?|slow(?:er|est)?|response times?|latency|up ?time)\b/, "performance"],
  [/\b(?:work ?flows?|pipelines?|automations?|jobs)\b/, "workflows"], [/\b(?:infrastructures?|hosting|servers?|systems?|health|healthy)\b/, "infrastructure"], [/\b(?:activity|activities|development|commits?|progress|changes|work)\b/, "activity"], [/\b(?:overview|summary|status|report|dashboard|doing|everything|figures|numbers|metrics)\b/, "overview"],
];
const topicIn = (s: string): Topic | undefined => /\binfrastructure (?:performance|speed)\b/.test(s) ? "infrastructure" : TOPIC.find(([r]) => r.test(s))?.[1];
/** These subjects belong to the companies and to nothing else on a phone or a computer. */
const OURS = new Set<Topic>(["dependencies", "finance", "agents", "database", "deployment", "architecture", "infrastructure", "costs", "workflows"]);
const SHOW = /^(?:(?:and|now|then|so|okay|ok|please)\s+)*(?:show|display|present|pull up|bring up|open|investigate|analy[sz]e|inspect|check|explain|give|tell|let me see|let's see|let us see|look at|let's look at|see|i want|i'd like|i need|visuali[sz]e|review|walk me through|take me|report|how|what|what's|what're|whats|which|is|are|any|do we|have we|compare)\b/;
const NOT = /\b(?:phone|computer|laptop|pc|battery|my (?:system|device)|app store|web ?site for|play|volume|brightness|alarm|timer)\b/;
const NUM: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, twelve: 12, fourteen: 14, thirty: 30, sixty: 60, ninety: 90 };
export function daysIn(s: string): number | null {
  const m = s.match(/\b(?:last|past|previous)? ?(\d{1,3}|a|one|two|three|four|five|six|seven|ten|twelve|fourteen|thirty|sixty|ninety) (days?|weeks?|months?)\b/); if (m && (/\b(?:last|past|previous)\b/.test(m[0]) || !/^a /.test(m[1] + " "))) { const n = NUM[m[1]] ?? Number(m[1]); return clampDays(n * (m[2][0] === "d" ? 1 : m[2][0] === "w" ? 7 : 30)); }
  return /\b(?:this|last|past) week\b/.test(s) ? 7 : /\b(?:this|past|last) month\b/.test(s) ? 30 : /\b(?:this|past|last) quarter\b/.test(s) ? 90 : /\btoday\b/.test(s) ? 1 : null;
}
const clampDays = (n: number) => Math.max(1, Math.min(90, n));
const ME = "(?:this|that|it|the|these|them|those|current)";
/** Asking for something to be done to a company or its code is never answered with a picture of it. */
const DO = /^(?:run|start|stop|restart|create|make|build|rebuild|deploy|redeploy|publish|roll ?back|search|look up|google|call|phone|text|message|e?mail|send|write|close|quit|play|delete|remove|commit|push|merge|install|uninstall|book|buy|pay|order|fix|repair|test|edit|change|move|rename|copy|clone|pull)\b(?! (?:up|the (?:chart|panel|window)))/;
/** Only words about what is on show, so that "minimise Chrome" stays about Chrome. */
const WINDOW = /^[a-z]+(?: (?:in|on|this|that|it|the|these|them|current|whole|panel|chart|view|report|window|section|dashboard|graph|diagram|presentation|card|table|full|screen|details?|detailed|bigger|larger|please))*$/;

const MODE: [RegExp, Mode][] = [[/^(?:executive|leadership|board)$/, "executive"], [/^(?:engineering|technical|technology)$/, "engineering"], [/^(?:financial|finance|money)$/, "financial"], [/^(?:research|investigation)$/, "research"], [/^communications?$/, "communication"]];
/** "Open the engineering workspace", with or without a company. */
export function modeIn(s: string): Mode | null { const m = s.match(/^(?:open|show|switch to|go to|enter|start|bring up|take me to|change to|move to|activate)(?: me)?(?: the| my| our)? (\w+) (?:workspace|work space|mode)\b/); return m ? MODE.find(([r]) => r.test(m[1]))?.[1] ?? null : null; }

/** `open` says whether something is on the desk, because "expand that" means nothing without it. */
export function understand(text: string, cx: Context, open: boolean): DeskCommand | null {
  const s = text.toLowerCase().replace(/[^\w\s'.-]+/g, " ").replace(/\.(?=\s|$)/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:um|uh|okay|ok|yes|yeah|sure|so|and|please|can you|could you|would you|will you|i want you to|jarvis)\s+)+/, "").replace(/\s+(?:please|for me|sir)$/g, "").replace(/^(?:now|then)\s+/, "");
  if (!s) return null; const bs = mentioned(s), topic = topicIn(s), days = daysIn(s), subject = (codes: string[], t: Topic, o: Partial<Ask> = {}): DeskCommand => ({ t: "show", ask: { businesses: codes, topic: t, days: days ?? cx.days, ...(codes.length > 1 ? { compare: true } : {}), ...o } });
  const mode = modeIn(s); if (mode) return { t: "workspace", ask: { businesses: bs.length ? bs.slice(0, 1) : ALL, topic: "overview", days: days ?? cx.days, mode } };
  // "Open the Noctra website" is for the browser.
  if (bs.length && /\b(?:web ?site|site|app|application|page|github|repo(?:sitory)?|project|folder|code)$/.test(s) && /^(?:open|launch|start|go to)\b/.test(s)) return null;

  const showing = /^(?:show|display|see|give|present|put|let me see|can i see|what|is there|do you have)\b/.test(s);
  if ((open || bs.length) && showing && !/\bgoogle\b/.test(s)) { if (/\bmaps?\b/.test(s)) return { t: "cannot", what: "map" }; if (/\bscreen ?shots?\b/.test(s)) return { t: "cannot", what: "screenshot" }; if (/\b(?:forecasts?|predictions?|projections?|predict)\b/.test(s)) return { t: "cannot", what: "forecast" }; }
  if (open) {
    if (/^(?:yes|yeah|yep|sure|ok(?:ay)?|go ahead|please do|do it|do that|look into it|investigate(?: (?:it|that|this))?)$/.test(s)) return { t: "offer" };
    if (/^(?:no|nope|not now|later|no thanks|no thank you)$/.test(s)) return { t: "offer", no: true };
    if (/^(?:continue|go on|carry on|resume|keep going|where were (?:we|you)|as you were(?: saying)?|finish(?: that)?)(?: (?:the )?(?:presentation|report|please))?$/.test(s)) return { t: "continue" };
    if (/^(?:say (?:that|it) again|repeat(?: (?:that|it))?|(?:what|pardon)(?: did you say)?|come again)$/.test(s)) return { t: "repeat" };
    if (/^(?:go |take me |return |get )?back\b.*|^return\b.*|^(?:show )?(?:the )?(?:original|previous|first) (?:overview|view|report|one|dashboard)$/.test(s) && !/\b(?:background|backup)\b/.test(s)) return { t: "back" };
    if (/^(?:refresh|update|reload|check again|read (?:it|that) again)\b(?: (?:this|that|it|them|the|these|data|figures|numbers|report|dashboard|view|chart))*$/.test(s)) return { t: "refresh" };
    if (new RegExp(`^(?:export|save|download|share|send me)\\b.*\\b(?:report|chart|this|that|it|view|presentation|data|dashboard)$`).test(s)) return { t: "export" };
    if (!bs.length && new RegExp(`^(?:expand|enlarge|zoom in(?: on)?|maximi[sz]e|make|full ?screen|open|show|focus on)\\b.*\\b(?:bigger|larger|full ?screen|detail(?:s|ed view| view)?|expand)\\b`).test(s) && (topic || /\bdetail|^make (?:it|this|that)\b/.test(s) || WINDOW.test(s)) || !bs.length && /^(?:full ?screen|expand|enlarge|maximi[sz]e|zoom)\b/.test(s) && (topic || WINDOW.test(s))) return { t: "act", do: topic || /\bdetail/.test(s) ? "expand" : "full", ...(topic && topic !== "overview" ? { topic } : {}) };
    if (/^(?:hide|close|remove|dismiss|get rid of|take away)\b/.test(s) && (new RegExp(`\\b${ME}$|\\b(?:panel|chart|view|report|window|section|dashboard|graph|diagram|presentation)$`).test(s) || (topic && !bs.length && /^(?:hide|close|remove) (?:the )?[\w ]+$/.test(s) && topic !== "overview"))) return { t: "act", do: "close" };
    if (/^put (?:that|it|this) (?:away|aside)$/.test(s) || /^(?:minimi[sz]e|collapse|shrink)\b/.test(s) && WINDOW.test(s)) return { t: "act", do: "minimise" };
    if (/^(?:restore|bring (?:it|that|them) back|un ?minimi[sz]e|exit full ?screen|leave full ?screen|make (?:it|that) smaller|normal size)\b/.test(s) && (WINDOW.test(s) || !/^restore/.test(s))) return { t: "act", do: "restore" };
    if (/^(?:present|presentation mode|focus mode)(?: mode)?$/.test(s)) return { t: "act", do: "present" };
    if (/^which\b|^who\b|\bwhich (?:one|of them|company|business)\b/.test(s) && /\b(?:better|best|faster|fastest|healthier|healthiest|stronger|higher|more|most|busier|busiest|ahead|slower|slowest|worse|worst|less|least|behind|weaker|lower)\b/.test(s)) return { t: "which", ...(topic ? { topic } : {}), worst: /\b(?:slow\w*|wors\w+|less|least|behind|weaker|lower)\b/.test(s) };
    if (!bs.length && /^(?:explain|describe|why|what does|what do|what is this|what's this|what is that|what's that|what am i|what are we|tell me (?:more )?about (?:this|that|it|the)|how (?:did|do) you (?:know|measure|get)|what's the difference|what is the difference|more detail|go deeper|elaborate|tell me more)\b/.test(s) && !/\b(?:system|computer|phone)\b/.test(s)) return /\bdifferen/.test(s) ? { t: "explain", difference: true } : { t: "explain", ...(topic && topic !== "overview" ? { topic } : {}) };
    // "Compare this with last month."
    if (/^compare\b/.test(s) && bs.length < 2 && /\b(?:last|previous|before|earlier|prior) ?(?:month|week|quarter|period|\d+ days)?\b/.test(s)) return subject(bs.length ? bs : cx.businesses.slice(0, 1), "activity", { versus: true, compare: undefined });
    if (days !== null && !bs.length && cx.businesses.length && (!topic || topic === "overview") && /^(?:show|just|only|make it|the|last|past|what about|how about|look at|give me|for|change)\b/.test(s)) return subject(cx.businesses, cx.topic);
  }
  if (NOT.test(s) || DO.test(s)) return null;
  // Questions about the group that name no company.
  if (!bs.length && SHOW.test(s)) {
    if (/\b(?:outstanding|operational)\b.*\b(?:issues?|problems?|work|items?)\b|^(?:show|open|review|check)(?: me)?(?: the| our| my)? operations$/.test(s)) return subject(ALL, "operations");
    if (/^compare\b/.test(s) && topic === "costs") return subject(ALL, "costs");
    if (topic === "memory" || topic === "communications" && /\b(?:communications|orion|drafts?|company|business)\b/.test(s)) return subject(ALL, topic);
    if (/^(?:show|open|compare|review|check|analy[sz]e)\b.*\bevidence\b/.test(s) && !cx.businesses.length) return subject(cx.recent.length ? cx.recent.slice(-1) : ALL, "research");
    if (topic === "deployment" && /\b(?:recent|latest|newest|last)\b/.test(s) && !(open && cx.businesses.length)) return subject(ALL, topic);
  }
  const every = /\b(?:all|every|each|my|our|the|whole|entire)\b.*\b(?:business(?:es)?|compan(?:y|ies)|subsidiar(?:y|ies)|portfolio|ventures|group)\b|^(?:show )?(?:portfolio|businesses|companies)$/.test(s) && !/\b(?:this|that|which) (?:business|company)\b/.test(s);
  if (/^compare\b|\bcompare[ds]?\b|\bversus\b|\bvs\b|\bagainst\b|\bdifference between\b/.test(s)) {
    const them = bs.length > 1 ? bs : bs.length === 1 ? [...new Set([...cx.businesses.filter((c) => c !== bs[0]).slice(-1), bs[0]])] : every ? ALL : cx.businesses.length > 1 ? cx.businesses : cx.recent.slice(-2);
    if (them.length > 1) return subject(them, topic ?? "overview"); if (bs.length || open) return them.length ? subject(them, topic ?? "overview") : null; return null;
  }
  if (every && !bs.filter((b) => b !== "orion").length && (SHOW.test(s) || /^(?:portfolio|all|my|our|the)\b/.test(s))) return subject(ALL, topic ?? "overview");
  // "Orion's current operational position" is about the whole group, not about the one site.
  if (bs.length === 1 && bs[0] === "orion" && (!topic || topic === "overview" || (topic === "operations" && /\b(?:position|standing|overall)\b/.test(s))) && /\b(?:position|standing|state of|operations?|operational|overall)\b/.test(s)) return subject(ALL, "overview");
  if (bs.length) {
    const only = s.replace(/\b(?:and|the|now|for|on|about|at|in|of|its|'s|please)\b/g, " ").split(/\s+/).filter(Boolean).length <= bs.length * 3;
    if (/^(?:what|how) about\b|^(?:and|also|add|include)\b/.test(s) && open && cx.businesses.length && !cx.businesses.includes(bs[0])) return subject([...new Set([...cx.businesses, ...bs])].slice(-4), topic ?? cx.topic);
    if (SHOW.test(s) || topic || only) return subject(bs, topic ?? (open && cx.investigating ? cx.investigating : "overview"));
    return null;
  }
  if (topic && SHOW.test(s)) {
    if (topic === "communications" || topic === "memory" || topic === "operations") return null;
    if (topic === "agents" || topic === "tasks" && /\b(?:pending|approvals?|orion|business|company)\b/.test(s)) return subject(ALL, topic);
    const group = topic === "finance" || topic === "costs" || topic === "users" && open;
    if (open && cx.businesses.length) return subject(cx.businesses, topic); if (OURS.has(topic) || group) return subject(cx.recent.length ? cx.recent.slice(-1) : ALL, topic);
  }
  return null;
}
/** What the context becomes once something is shown. */
export function follow(cx: Context, a: Ask, said: string): Context {
  const group = ["agents", "tasks", "operations", "memory", "communications"].includes(a.topic), all = a.businesses.length === ALL.length;
  return { businesses: group ? cx.businesses : a.businesses, topic: a.topic, days: a.days, recent: group || all ? cx.recent : [...cx.recent.filter((r) => !a.businesses.includes(r)), ...a.businesses].slice(-4), investigating: a.topic === "overview" ? null : ["finance", "users", "performance", "infrastructure", "database", "deployment", "activity", "architecture", "errors", "timeline", "research", "dependencies", "workflows"].includes(a.topic) ? a.topic : null, asked: [...cx.asked, said].slice(-10) };
}
