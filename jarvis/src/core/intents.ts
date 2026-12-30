// Offline command understanding. A small grammar over normalised speech; no network, no model.
// Anything it does not recognise goes to the AI when one is connected, and is otherwise reported as not understood.
export type Intent = { tool: string; args: Record<string, unknown> };
export type Parsed =
  | { kind: "tools"; intents: Intent[] }
  | { kind: "ui"; command: UiCommand }
  | { kind: "approve" | "reject"; text: string }
  | { kind: "greeting" } | { kind: "stop" } | { kind: "unknown"; text: string };
export type UiCommand =
  | { type: "holo"; open: boolean } | { type: "hide" } | { type: "show" } | { type: "camera"; on: boolean } | { type: "mic"; on: boolean }
  | { type: "panel"; name: string; open: boolean } | { type: "clear" } | { type: "desktop_pointer"; on: boolean } | { type: "calibrate" };

const NUM: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, half: 50, full: 100, maximum: 100, max: 100, minimum: 0 };
export function numberIn(s: string): number | null {
  const d = s.match(/\b(\d{1,3})\b/); if (d) return Number(d[1]);
  let v: number | null = null;
  for (const w of s.split(/[\s-]+/)) if (w in NUM) { const n = NUM[w]; v = v !== null && v >= 20 && v < 100 && n < 10 && v % 10 === 0 ? v + n : v !== null && n === 100 ? 100 : n; }
  return v;
}

export const WAKE = /^(?:(?:hey|hi|ok|okay|alright|all right|yo|hello)\s+)?(?:j[ae]r[vb][ieu]s+|jarvi[sz]|jervis|jardis|[dt][ae]r[vd][iu]s|javis|jarviss?|travis(?=\s|$))\b[\s,]*/i;
/** Removes a leading wake word. `addressed` is true when it was there. */
export function stripWake(text: string): { addressed: boolean; rest: string } {
  const t = text.trim().replace(/^[^a-z0-9]+/i, "").replace(/j\.?\s?a\.?\s?r\.?\s?v\.?\s?i\.?\s?s\.?/i, "jarvis").replace(/^((?:hey|ok|okay|alright|all right|hi|hello)),/i, "$1");
  const m = t.match(WAKE);
  if (m) return { addressed: true, rest: t.slice(m[0].length).trim() };
  const tail = t.match(/^(.*?)[,\s]+jarvis[.!?]?$/i); // "take a screenshot, Jarvis"
  return tail ? { addressed: true, rest: tail[1].trim() } : { addressed: false, rest: t };
}

export function clean(text: string): string {
  return text.toLowerCase().replace(/[.,!?;:"]+(?=\s|$)/g, " ").replace(/%/g, " percent").replace(/[’]/g, "'").replace(/\s+/g, " ").trim()
    .replace(/^(?:(?:please|just|now|so|um|uh|and|then|alright|all right|okay|ok|let's|can you|could you|would you|will you|i want you to|i'd like you to|i need you to|go ahead and)\s+)+/, "")
    .replace(/\s+(?:please|for me|now|right now|sir|thanks|thank you|then|will you|would you)$/g, "").replace(/\s+(?:please|for me|then)$/g, "")
    // speech recogniser slips that were measured in testing
    .replace(/\bincreased?( of| my| the| a)?\b/g, "increase$1").replace(/\bdecreased?\b/g, "decrease").replace(/\btwitch to\b/g, "switch to").replace(/\b(post|pulse|clothes) the (active|current)\b/g, "close the $2")
    .replace(/\bshu?i?t down\b/g, "shut down").replace(/\bshutdown\b/g, "shut down").replace(/\b(?:w?ho(?:l[oae]w?|le|ld|or)|hollow)(?: of)?(?:[- ]?(?:desk|deck|disc|disk|dash?|dass|days|dec|das|des))\b/g, "holo desk").trim();
}

type Rule = [RegExp, (m: RegExpMatchArray, s: string) => Intent | Parsed | null];
const T = (tool: string, args: Record<string, unknown> = {}): Intent => ({ tool, args });
const UI = (command: UiCommand): Parsed => ({ kind: "ui", command });
const app = (s: string) => s.replace(/^(?:the|my|a|an)\s+/, "").replace(/\s+(?:app|application|program|window|browser)$/, (x) => (/^browser$/.test(s.trim()) ? x : "")).trim();
const PANELS = "system|performance|apps|applications|launcher|activity|history|audit|voice|conversation|chat|files|projects|settings|tracking|camera|clock|windows|media|processes|controls";

const RULES: Rule[] = [
  [/^(?:activate|open|start|launch|show|bring up|enter)(?: the| my)? holo ?desk$/, () => UI({ type: "holo", open: true })],
  [/^(?:close|exit|leave|deactivate|hide)(?: the)? holo ?desk$/, () => UI({ type: "holo", open: false })],
  [/^(?:go to sleep|stand by|standby|go away|hide(?: yourself)?|dismiss(?:ed)?|that(?:'s| is| will be) all|minimi[sz]e yourself|show (?:me )?(?:my|the) desktop)$/, (_m, s) => (/desktop/.test(s) ? T("keys.press", { key: "show_desktop" }) : UI({ type: "hide" }))],
  [/^(?:wake up.*|come back|show yourself|are you (?:there|up|awake)|daddy's home|i'm home|.*\bdad+y'?s home)$/, () => ({ kind: "greeting" })],
  [/^(?:hello|hi|hey|good (?:morning|afternoon|evening))$/, () => ({ kind: "greeting" })],
  [/^(?:turn|switch|shut) (on|off)(?: the| my)? (camera|webcam|microphone|mic)$|^(?:turn|switch|shut)(?: the| my)? (camera|webcam|microphone|mic) (on|off)$/, (m) => { const on = (m[1] ?? m[4]) === "on"; return UI(/cam/.test(m[2] ?? m[3]) ? { type: "camera", on } : { type: "mic", on }); }],
  [/^(?:stop|disable|mute)(?: the| my)? (camera|webcam|microphone|mic|listening|watching)(?: me)?$/, (m) => UI(/cam|watch/.test(m[1]) ? { type: "camera", on: false } : { type: "mic", on: false })],
  [/^(?:start|enable|turn on|take|give me)(?: the| my)? (?:hand|gesture|desktop|mouse|pointer|cursor)(?: (?:control|mode|pointer|tracking))?(?: of the desktop)?$|^control (?:the|my) (?:desktop|computer|screen|mouse)$/, () => UI({ type: "desktop_pointer", on: true })],
  [/^(?:stop|disable|turn off|release)(?: the| my)? (?:hand|gesture|desktop|mouse|pointer|cursor)(?: (?:control|mode|pointer|tracking))?$/, () => UI({ type: "desktop_pointer", on: false })],
  [/^(?:calibrate|recalibrate)(?: .*)?$/, () => UI({ type: "calibrate" })],
  [/^(?:clear|close all|clear all)(?: the)?(?: (?:desk|panels?|screen|everything))?$/, () => UI({ type: "clear" })],

  // volume
  [/^(?:unmute|turn (?:the )?sound (?:back )?on)(?: .*)?$/, () => T("volume.mute", { muted: false })],
  [/^(?:mute|silence)(?: .*)?$/, () => T("volume.mute", { muted: true })],
  [/\b(?:volume|sound)\b/, (_m, s) => {
    if (/^(?:what|how|tell me|check|is)\b/.test(s)) return T("volume.get");
    const n = numberIn(s);
    if (n !== null && !/\bby\b/.test(s)) return T("volume.set", { level: n });
    if (/\b(up|increased?|raised?|louder|higher|more|boost)\b/.test(s)) return T("volume.change", { delta: n ?? 10 });
    if (/\b(down|decreased?|lowere?d?|reduced?|quieter|less|drop)\b/.test(s)) return T("volume.change", { delta: -(n ?? 10) });
    return null;
  }],
  [/^(?:make it |be )?(louder|quieter)$|^turn it (up|down)$/, (m) => T("volume.change", { delta: /louder|up/.test(m[1] ?? m[2]) ? 10 : -10 })],
  // brightness
  [/\b(?:brightness|screen brighter|screen dimmer|brighter|dimmer|dim the (?:screen|display))\b/, (_m, s) => {
    if (/^(?:what|how|tell me|check)\b/.test(s)) return T("brightness.get");
    const n = numberIn(s);
    if (n !== null && !/\bby\b/.test(s)) return T("brightness.set", { level: n });
    return T("brightness.change", { delta: (/\b(down|decrease|lower|reduce|dim|dimmer|less)\b/.test(s) ? -1 : 1) * (n ?? 10) });
  }],
  // power
  [/^lock(?: (?:the|my|this))?(?: (?:computer|pc|workstation|screen|laptop|it))?$/, () => T("power.lock")],
  [/^(?:shut down|power off|turn off)(?: (?:the|my|this))?(?: (?:computer|pc|workstation|laptop|machine|system))?$/, () => T("power.shutdown")],
  [/^(?:restart|reboot)(?: (?:the|my|this))?(?: (?:computer|pc|workstation|laptop|machine|system))?$/, () => T("power.restart")],
  [/^(?:put|send) (?:the|my|this) (?:computer|pc|workstation|laptop|machine) to sleep$|^(?:sleep|hibernate)(?: (?:the|my) (?:computer|pc|laptop))?$/, () => T("power.sleep")],
  // screen and media
  [/\b(?:screenshot|screen shot|capture (?:the|my) screen)\b/, () => T("screen.screenshot")],
  [/^(?:next|skip)(?: (?:the|this))?(?: (?:song|track|one|music|video))?$/, () => T("media.control", { action: "next" })],
  [/^(?:previous|last|go back a)(?: (?:song|track|one))$/, () => T("media.control", { action: "previous" })],
  [/^(?:play|pause|resume|unpause|stop)(?: (?:the|my|some))?(?: (?:selected|current))?(?: (?:music|song|track|playback|media|video|playlist))?$/, (_m, s) => (s === "stop" ? { kind: "stop" } : T("media.control", { action: "play_pause" }))],
  // system
  [/\b(?:what|which|who)\b.*\b(?:memory|ram)\b|\bmost (?:memory|ram)\b/, () => T("system.processes", { sort: "memory" })],
  [/\b(?:what|which)\b.*\b(?:cpu|processor|processing)\b|\bmost cpu\b|\bslowing\b/, () => T("system.processes", { sort: "cpu" })],
  [/\b(?:what happened to|what's wrong with|what is wrong with|diagnose|check|how is|how's|why is)\b.*\b(?:computer|pc|system|machine|laptop)\b/, () => T("system.diagnose")],
  [/\b(?:system (?:performance|status|health|stats)|performance|how much (?:storage|disk|space|memory|ram|battery)|battery|storage|disk space|cpu usage|temperature|network status)\b/, () => T("system.status")],
  [/^(?:what|which|list|show me)\b.*\b(?:running|open)\b.*\b(?:apps?|applications?|programs?|windows)\b|^(?:list|show)(?: me)?(?: my| the| all)?(?: open| running)? (?:windows|apps running)$|^what(?:'s| is) (?:open|running)$/, () => T("window.list")],
  // windows and tabs
  [/^(?:open|new)(?: a)?(?: new)? tab$/, () => T("keys.press", { key: "new_tab" })], [/^close(?: the| this| that)?(?: current)? tab$/, () => T("keys.press", { key: "close_tab" })],
  [/^(?:next|switch) tab$/, () => T("keys.press", { key: "next_tab" })], [/^(?:previous|last) tab$/, () => T("keys.press", { key: "previous_tab" })], [/^(?:refresh|reload)(?: .*)?$/, () => T("keys.press", { key: "refresh" })],
  [/^(?:go )?back$/, () => T("keys.press", { key: "back" })], [/^(?:go )?forward$/, () => T("keys.press", { key: "forward" })],
  [/^(?:next window|switch(?: the)? windows?|alt tab)$/, () => T("keys.press", { key: "next_window" })],
  [/^(?:next|switch)(?: virtual)? desktop$/, () => T("keys.press", { key: "next_desktop" })], [/^previous(?: virtual)? desktop$/, () => T("keys.press", { key: "previous_desktop" })],
  [/^(scroll|page) (up|down)$/, (m) => T("keys.press", { key: m[2] === "up" ? "page_up" : "page_down" })],
  [/^(copy|paste|cut|undo|redo|save|select all|escape|press enter|press escape)(?: (?:that|this|it))?$/, (m) => T("keys.press", { key: m[1].replace("press ", "").replace(" ", "_") })],
  [/^(minimi[sz]e|maximi[sz]e|restore)(?: (.+))?$/, (m) => T("window.state", { state: m[1].replace("ise", "ize"), ...(m[2] && !/^(?:it|this|that|(?:the|this)?\s*(?:active |current )?(?:window|app|application))$/.test(m[2]) ? { name: app(m[2]) } : {}) })],
  [/^(?:type|write|dictate) (.+)$/, (m) => T("text.type", { text: m[1] })],
  // projects, workspaces, GitHub
  [/^(?:switch|change|go|open|move) (?:to )?(?:my |the )?(.+?) (?:workspace|work space)$/, (m) => T("workspace.open", { name: m[1] })],
  [/^(?:open|show|go to|bring up)(?: (?:the|my|our))? (.+?) (?:repository|repo|positor[iy]+|github)(?: (?:on|in) github)?$/, (m) => T("github.open", { repo: m[1] })],
  [/^open(?: (?:the|my))? project$/, () => T("project.open", {})],
  [/^(?:open|launch|load)(?: (?:the|my))? (?:project (.+)|(.+?) project)$/, (m) => T("project.open", { name: m[1] ?? m[2] })],
  [/^(?:run|start) (?:the )?(.+?) (?:for|on|in) (?:the |my )?(.+?)(?: project)?$/, (m) => T("project.run", { workflow: m[1], project: m[2] })],
  // files
  [/^(?:search|look|find)(?: for)?(?: (?:the|a|my))? (?:documents?|files?)(?: (?:that )?i (?:worked on|edited|opened|used|changed|was working on))?(?: (yesterday|today|last week|this week|recently))$/, (m) => T("files.search", { query: "", when: m[1].replace(" ", "_") })],
  [/^(?:search|look|find)(?: for)?(?: (?:the|a|my))? (?:document|file|folder)s? (?:called|named|about|with) (.+)$/, (m) => T("files.search", { query: m[1] })],
  [/^(?:find|locate)(?: (?:the|a|my))? (.+?) (?:document|file|folder)$/, (m) => T("files.search", { query: m[1] })],
  [/^open(?: (?:the|my))? (downloads|documents|desktop|pictures|music|videos|home)(?: folder)?$/, (m) => T("files.open_folder", { folder: m[1] })],
  [/^open (?:the )?(first|second|third|fourth|fifth|last|1st|2nd|3rd)(?: (?:one|file|result|document))?$/, (m) => T("files.open_result", { index: { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, fifth: 5, last: -1 }[m[1]] })],
  // web
  [/^(?:google|search (?:the web|online|google|the internet) for|web search(?: for)?|look up) (.+)$/, (m) => T("web.search", { query: m[1] })],
  [/^(?:go to|open|visit)(?: the)?(?: website| site)? ((?:[a-z0-9-]+(?:\.| dot ))+[a-z]{2,})$/, (m) => T("web.open", { url: `https://${m[1].replace(/ dot /g, ".")}` })],
  [new RegExp(`^(?:show|open|bring up|display)(?: me)?(?: (?:the|my))? (${PANELS})(?: (?:panel|view|usage|monitor))?$`), (m) => UI({ type: "panel", name: m[1], open: true })],
  [new RegExp(`^(?:close|hide)(?: (?:the|my))? (${PANELS}) (?:panel|view|monitor)$`), (m) => UI({ type: "panel", name: m[1], open: false })],
  // apps, last because "open X" is the widest rule
  [/^(?:close|quit|exit)(?: (?:the|this|that))?(?: (?:active|current|focused))?(?: (?:app|application|window|program|it))?$/, () => T("app.close", {})],
  [/^(?:close|quit|exit|kill) (.+)$/, (m) => T("app.close", { name: app(m[1]) })],
  [/^(?:switch|change|go) to (.+)$/, (m) => T("window.focus", { name: app(m[1]) })],
  [/^(?:open|launch|start|run|bring up|fire up)(?: up)? (.+)$/, (m) => (/^(?:my |the |a )?(?:web )?browser$/.test(m[1]) ? T("web.open_browser") : T("app.launch", { name: app(m[1]) }))],
];

const APPROVE = /^(?:(?:yes|yeah|yep|sure|okay|ok|alright|correct|affirmative)\b.*|(?:do it|go ahead|go for it|approve(?:d)?|confirm(?:ed)?|proceed|start it|just go ahead|print it|make it so|please do|absolutely)\b.*)$/;
const REJECT = /^(?:(?:no|nope|nah|negative)\b.*|(?:cancel|stop|don't|do not|abort|reject|deny|never ?mind|forget it|leave it)\b.*)$/;

export function parse(text: string, opts: { pending?: boolean } = {}): Parsed {
  const raw = text.toLowerCase().replace(/[.,!?]+/g, " ").replace(/\s+/g, " ").trim();
  const s = clean(text);
  if (!s && !raw) return { kind: "greeting" };
  if (opts.pending) {
    // While a question is open, refusal wins over approval: "no, don't do it" contains "do it".
    if (REJECT.test(raw) || /\b(?:don't|do not|cancel|never ?mind)\b/.test(raw)) return { kind: "reject", text: s };
    if (APPROVE.test(raw) || APPROVE.test(s)) return { kind: "approve", text: s };
  }
  if (/^(?:stop|quiet|be quiet|silence|shush|enough|stop talking|shut up|cancel|never ?mind)$/.test(s)) return { kind: "stop" };
  const one = single(s);
  // Several commands in one breath: only when every part is understood.
  const parts = s.split(/\s*(?:\band then\b|\bthen\b|\band\b|\bafter that\b)\s*/).map(clean).filter(Boolean);
  if (parts.length > 1 && parts.length <= 4) {
    // "open Chrome and Spotify": the second part borrows the verb.
    let verb = "";
    const rs = parts.map((p) => { const v = p.match(/^(open|launch|start|close|quit)\b/)?.[1]; if (v) { verb = v; return single(p); } return single(p) ?? (verb ? single(`${verb} ${p}`) : null); });
    if (rs.every((r) => r && "tool" in r) && !(one && "tool" in one && ["text.type", "web.search"].includes(one.tool))) return { kind: "tools", intents: rs as Intent[] };
  }
  if (one) return "tool" in one ? { kind: "tools", intents: [one] } : one;
  return { kind: "unknown", text: text.trim() };
}
function single(s: string): Intent | Parsed | null {
  for (const [re, f] of RULES) { const m = s.match(re); if (m) { const r = f(m, s); if (r) return r; } }
  return null;
}
