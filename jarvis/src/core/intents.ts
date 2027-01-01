// Offline command understanding. A small grammar over normalised speech; no network, no model.
// Anything it does not recognise goes to the AI when one is connected, and is otherwise reported as not understood.
import { windowsPage } from "./winsettings";
export type Intent = { tool: string; args: Record<string, unknown> };
export type Parsed =
  | { kind: "tools"; intents: Intent[] }
  | { kind: "ui"; command: UiCommand }
  | { kind: "approve" | "reject"; text: string }
  | { kind: "greeting" } | { kind: "stop" } | { kind: "unknown"; text: string };
export type UiCommand =
  | { type: "holo"; open: boolean } | { type: "desk" } | { type: "hide" } | { type: "show" } | { type: "camera"; on: boolean } | { type: "mic"; on: boolean }
  | { type: "panel"; name: string; open: boolean } | /** A place from the menu that is not a presentation. */ { type: "place"; name: "intelligence" | "workspaces" | "memory" } | { type: "clear" } | { type: "desktop_pointer"; on: boolean } | { type: "calibrate" };

const NUM: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, half: 50, full: 100, maximum: 100, max: 100, minimum: 0 };
export function numberIn(s: string): number | null {
  const d = s.match(/\b(\d{1,3})\b/); if (d) return Number(d[1]);
  let v: number | null = null;
  for (const w of s.split(/[\s-]+/)) if (w in NUM) { const n = NUM[w]; v = v !== null && v >= 20 && v < 100 && n < 10 && v % 10 === 0 ? v + n : v !== null && n === 100 ? 100 : n; }
  return v;
}

export const WAKE = /^(?:(?:hey|hi|ok|okay|alright|all right|yo|hello)\s+)?(?:j[ae]r[vb][ieu]s+|jarvi[sz]|jervis|jardis|[dt][ae]r[vd][iu]s|javis|d[ae]rvish|jarviss?|travis(?=\s|$))\b[\s,]*/i;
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
    .replace(/\bshu?i?t down\b/g, "shut down").replace(/\bshutdown\b/g, "shut down").replace(/\bto-day\b/g, "today").replace(/\b(?:wi-? ?fi|white? ?fi|wife,?(?: (?:my|by|thy|ice|i))?) (?=settings\b)/g, "wifi ").replace(/\b(?:w?ho(?:l[oae]w?|le|ld|or)|hollow)(?: of)?(?:[- ]?(?:desk|deck|disc|disk|dash?|dass|days|dec|das|des))\b/g, "holo desk").trim();
}

type Rule = [RegExp, (m: RegExpMatchArray, s: string) => Intent | Parsed | null];
const T = (tool: string, args: Record<string, unknown> = {}): Intent => ({ tool, args });
const UI = (command: UiCommand): Parsed => ({ kind: "ui", command });
const app = (s: string) => s.replace(/^(?:the|my|a|an)\s+/, "").replace(/\s+(?:app|application|program|window|browser)$/, (x) => (/^browser$/.test(s.trim()) ? x : "")).trim();
const PANELS = "system|performance|apps|applications|launcher|activity|history|audit|voice|conversation|chat|files|projects|settings|tracking|camera|clock|windows|media|processes|controls|memory";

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
  [/^(?:go|take me|return|get)(?: back)? (?:home|to (?:the )?(?:home|main)(?: screen| page)?|to (?:the )?intelligence(?: interface| core| screen)?)$|^(?:open|show|go to)(?: me)?(?: the)? (?:intelligence(?: interface| core| screen)?|core|home screen)$/, () => UI({ type: "place", name: "intelligence" })],
  [/^(?:open|show|go to|list|change|switch)(?: me)?(?: (?:the|my|all))* workspaces$|^(?:which|what) workspaces (?:are there|do (?:i|you|we) have)$/, () => UI({ type: "place", name: "workspaces" })],
  [/^(?:open|show|go to)(?: me)?(?: (?:the|your))? memory$|^what (?:do|have) you (?:remember|remembered|know about me|saved)(?: about (?:me|us))?$/, () => UI({ type: "place", name: "memory" })],
  [/^(?:clear|close all|clear all)(?: the)?(?: (?:desk|panels?|screen|everything))?$/, () => UI({ type: "clear" })],

  // volume
  [/^(?:unmute|turn (?:the )?sound (?:back )?on|turn (?:back )?on (?:the )?sound)(?: .*)?$/, () => T("volume.mute", { muted: false })],
  [/^(?:mute|silence|turn (?:the )?sound off|turn off (?:the )?sound)(?: .*)?$/, () => T("volume.mute", { muted: true })],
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
  [/^(?:what(?:'s| is)? (?:the )?(?:current )?time(?: is it)?(?: now| right now)?|what time is it(?: now| right now)?|tell me the time|do you have the time)$/, () => T("clock.read", { what: "time" })],
  [/^(?:what(?:'s| is)? (?:the |today's )?(?:date|day)(?: is it| today| is it today)?|what(?:'s| is) today|what day is (?:it|today)(?: today)?|tell me the date)$/, () => T("clock.read", { what: "date" })],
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
  [/^(?:close|quit|exit)(?: (?:the|this|that))?(?: (?:active|current|focused))?(?: (?:app|applications?|window|program|it))?$/, () => T("app.close", {})],
  [/^(?:close|quit|exit|kill) (.+)$/, (m) => T("app.close", { name: app(m[1]) })],
  [/^(?:switch|change|go) to (.+)$/, (m) => T("window.focus", { name: app(m[1]) })],
  [/^(?:open|launch|start|run|bring up|fire up)(?: up)? (.+)$/, (m) => (/^(?:my |the |a )?(?:web )?browser$/.test(m[1]) ? T("web.open_browser") : T("app.launch", { name: app(m[1]) }))],
];

// ---- computer only
const NTH: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, fifth: 5, it: 1, that: 1, this: 1 };
const ONE = "(?:the )?(first|second|third|fourth|fifth|1st|2nd|3rd|it|that|this)(?: (?:one|file|result|document))?", FOLDER = "(downloads|documents|desktop|pictures|music|videos)", LIGHT = "((?!night ?light)(?:[\\w'-]+ )*(?:lights?|lamps?))";
const re = (s: string) => new RegExp(s);
const DESKTOP: Rule[] = [
  // The same words as on a phone, where Android says what they mean there.
  [/^(play|resume|unpause|start|put on)(?: (?:the|my|some|me|a))*(?: (selected|chosen|favou?rite|current))?(?: (music|songs?|tracks?|playback|media|video|playlist))?$/, (m, s) => (m[1] === "start" || m[1] === "put on") && !m[3] ? null : T("media.play", { chosen: /\b(?:selected|chosen|favou?rite|playlist)\b|\bmy (?:music|songs?)\b/.test(s) })],
  [/^(?:pause|stop)(?: (?:the|my))?(?: (?:music|songs?|tracks?|playback|media|video|playlist))$|^pause$/, () => T("media.control", { action: "pause" })],
  // Windows settings
  [/^(?:open|show)(?: (?:the|my|me))*(?: (?:windows|computer|system|pc) settings| control panel)$/, () => T("settings.open", { page: "all" })],
  [/^(?:(?:check for|open|show|install)(?: the| my)? windows updates?)$/, () => T("settings.open", { page: "update" })],
  [/^(?:open|show|go to|change)(?: (?:the|my|me))*(?: windows)? (.+?) settings$/, (m) => { const p = windowsPage(m[1]); return p && T("settings.open", { page: p }); }],
  [/^(?:turn|switch) (?:on|off)(?: (?:the|my))? (.+)$|^(?:turn|switch)(?: (?:the|my))? (.+) (?:on|off)$/, (m) => { const s = m[1] ?? m[2]; return /^(?:blue ?tooth|wi-?fi|wireless|(?:air|aero)\w*plane mode|flight mode|vpn|night ?light|do not disturb|focus(?: mode| assist)?|dark mode|notifications)$/.test(s) ? T("settings.open", { page: windowsPage(s) }) : null; }],
  // this app
  [/^(?:check for (?:an? )?(?:new )?(?:updates?|versions?)|is there (?:an? )?(?:new )?(?:update|version)|update (?:yourself|jarvis))$/, () => T("app.update")],
  // files from the last search
  [re(`^(move|copy) ${ONE} (?:to|into|in)(?: (?:the|my))? ${FOLDER}(?: folder)?$`), (m) => T(`files.${m[1]}`, { index: NTH[m[2]], folder: m[3] })],
  [re(`^rename ${ONE} (?:to|as) (.+)$`), (m) => T("files.rename", { index: NTH[m[1]], name: m[2] })],
  [re(`^(?:delete|remove|bin|trash) ${ONE}$`), (m) => T("files.delete", { index: NTH[m[1]] })],
  [re(`^(?:create|make|add)(?: a)?(?: new)? folder (?:called|named)? ?(.+?)(?: (?:in|on|inside)(?: (?:the|my))? ${FOLDER}(?: folder)?)?$`), (m) => T("files.create_folder", { name: m[1], ...(m[2] ? { in: m[2] } : {}) })],
  // GitHub
  [/^(?:create|open|file|add|make)(?: an?)?(?: new)? issue (?:in|on|for)(?: the)? (.+?)(?: repository| repo)? (?:called|titled|saying|named|that says) (.+)$/, (m) => T("github.create_issue", { repo: m[1], title: m[2] })],
  [/^(?:what|which|show|list|read|any|are there|how many|do i have|check)\b(?!.*\bwindows\b).*?\b(issues|pull requests|commits)\b(?:.*?\b(?:in|on|of|for)(?: the)? (.+?)(?: repository| repo)?)?$/, (m) => T("github.read", { what: m[1] === "pull requests" ? "pulls" : m[1], ...(m[2] ? { repo: m[2] } : {}) })],
  [/^(?:did|has|is|how is|how's|what's|what is|check|show)\b.*?\b(?:builds?|pipeline)\b(?: (?:pass|passed|passing|fail|failed|status|finished|doing|green))*(?: (?:in|on|of|for)(?: the)? (.+?)(?: repository| repo)?)?(?: (?:pass|passed|passing|fail|failed|green))?$/, (m) => T("github.read", { what: "builds", ...(m[1] ? { repo: m[1] } : {}) })],
  // connected devices that have a name of their own
  [re(`^(?:set|dim|turn|change|brighten|put)(?: (?:up|down))?(?: (?:the|my))? ${LIGHT}(?: brightness)? (?:to|at) (.+)$`), (m) => { const n = numberIn(m[2]); return n === null ? null : T("device.set", { name: m[1], level: n }); }],
  [/^(open|close|raise|lower)(?: (?:the|my))? ((?:[\w'-]+ )*(?:blinds?|curtains?|shutters?|garage(?: door)?))$/, (m) => T("device.set", { name: m[2], on: m[1] === "open" || m[1] === "raise" })],
  [/^set(?: (?:the|my))? ((?:[\w'-]+ )*(?:thermostat|heating|heater)) to (.+?)(?: degrees)?$/, (m) => { const n = numberIn(m[2]); return n === null ? null : T("device.temperature", { name: m[1], degrees: n }); }],
  [/^(?:list|show|what are)(?: (?:me|all|the|my))*(?: connected| smart| home)* devices$|^(?:what|which) (?:lights|devices) are on$/, () => T("device.list")],
  [/^(?:what's|what is)(?: the)? ((?:temperature|humidity) (?:in|of) (?:the )?(?!(?:my |the |this )?(?:computer|pc|laptop|machine|system|processor|cpu)\b).+)$/, (m) => T("device.read", { name: m[1].replace(/^(\w+) (?:in|of) (?:the )?(.+)$/, "$2 $1") })],
  [re(`^(?:is|are)(?: (?:the|my))? ${LIGHT} (?:on|off)$`), (m) => T("device.read", { name: m[1] })],
  [/^(?:activate|start|set)(?: (?:the|my))? (.+?) (?:scene|mood)$|^press(?: (?:the|my))? (.+?) button$/, (m) => T("device.start", { name: m[1] ?? m[2] })],
];
/** Tried after everything else, because "turn X on" fits so much. */
const DESKTOP_LAST: Rule[] = [[/^(?:turn|switch) (on|off)(?: (?:the|my))? (.+)$|^(?:turn|switch)(?: (?:the|my))? (.+) (on|off)$/, (m) => T("device.set", { name: m[2] ?? m[3], on: (m[1] ?? m[4]) === "on" })]];

// ---- phone only: things a computer has no use for, or that mean something else on a phone
/** "one and a half hours", "ninety seconds", "half an hour", "1 hour and 20 minutes" -> seconds */
export function seconds(s: string): number | null {
  let total = 0, found = false;
  for (const m of s.matchAll(/(.*?)\b(hours?|minutes?|mins?|seconds?|secs?)\b(?:(?= and a half)( and a half))?/g)) {
    let before = m[1], n: number | null = 0;
    if (/\bhalf an?\s*$/.test(before)) n = 0.5;
    else { const half = / and a half\s*$/.test(before); if (half) before = before.replace(/ and a half\s*$/, ""); n = numberIn(before) ?? (/\b(?:an?|one)\s*$/.test(before) ? 1 : null); if (n !== null && half) n += 0.5; }
    if (n === null) return null; if (m[3]) n += 0.5;
    total += n * (m[2][0] === "h" ? 3600 : m[2][0] === "m" ? 60 : 1); found = true;
  }
  return found && total >= 1 ? Math.round(total) : null;
}
/** "7:30 am", "half past six", "quarter to eight tonight", "nineteen hundred" -> the next time the clock shows it. */
export function clockTime(s: string, now = new Date()): { hour: number; minute: number } | null {
  const pm = /\bp\.?\s?m\b|\b(?:evening|afternoon|tonight)\b/.test(s), am = /\ba\.?\s?m\b|\bmorning\b/.test(s); let h: number, m = 0;
  if (/\bnoon\b|\bmidday\b/.test(s)) return { hour: 12, minute: 0 }; if (/\bmidnight\b/.test(s)) return { hour: 0, minute: 0 };
  const rel = s.match(/\b(half|quarter|[a-z]+(?:[ -][a-z]+)?|\d{1,2})(?: minutes?)? (past|to) ([a-z]+|\d{1,2})\b/), d = s.match(/\b(\d{1,2})[:. ]?(\d{2})\b/);
  if (rel && (NUM[rel[3]] ?? Number(rel[3])) >= 0) {
    const n = rel[1] === "half" ? 30 : rel[1] === "quarter" ? 15 : numberIn(rel[1]); if (n === null) return null;
    h = NUM[rel[3]] ?? Number(rel[3]); m = n; if (rel[2] === "to") { h = h === 1 ? 12 : h - 1; m = 60 - n; }
  } else if (d) { h = Number(d[1]); m = Number(d[2]); }
  else {
    const w = s.split(/[\s-]+/).map((x) => (/^\d{1,2}$/.test(x) ? Number(x) : /^(?:oh|o)$/.test(x) ? 0 : x === "hundred" || x === "half" ? undefined : NUM[x])).filter((x): x is number => x !== undefined && x < 60);
    if (!w.length) return null; h = w[0]; let r = w.slice(1); if (h === 20 && r.length && r[0] > 0 && r[0] < 4) { h += r[0]; r = r.slice(1); } m = r.reduce((a, b) => a + b, 0);
  }
  if (h > 23 || m > 59) return null;
  if (h > 12 || h === 0) return { hour: h, minute: m };
  if (pm) return { hour: h === 12 ? 12 : h + 12, minute: m }; if (am) return { hour: h % 12, minute: m };
  // Nothing said morning or evening: whichever comes first.
  const t = now.getHours() * 60 + now.getMinutes(), a = (h % 12) * 60 + m, wait = (x: number) => (x - t + 1440) % 1440 || 1440;
  return wait(a) <= wait(a + 720) ? { hour: h % 12, minute: m } : { hour: (h % 12) + 12, minute: m };
}
const PAGES = "wi-?fi|bluetooth|sound|display|battery|location|airplane mode|flight mode|aeroplane mode|mobile data|storage|security|apps?|date|language";
const PHONE: Rule[] = [
  [/^search(?: for)? (?!.*\b(?:files?|documents?|folders?)\b)(?!(?:the web|online|google|the internet)\b)(.+)$/, (m) => T("web.search", { query: m[1] })],
  [/\b(?:flash ?light|torch)\b/, (_m, s) => (/\b(?:off|stop|disable|kill|out)\b/.test(s) ? T("torch.set", { on: false }) : /\b(?:on|start|enable|activate|open|use|give|need|light)\b|^(?:the |my )?(?:flash ?light|torch)$/.test(s) ? T("torch.set", { on: true }) : null)],
  [/\b(?:timer|count ?down)\b/, (_m, s) => { const n = seconds(s); return n === null ? null : T("timer.set", { seconds: n }); }],
  [/^(?:remind|wake) me(?: up)? in (.+)$/, (m) => { const n = seconds(m[1]); return n === null ? null : T("timer.set", { seconds: n }); }],
  [/\balarm\b|^wake me(?: up)? at\b/, (_m, s) => { const n = / in \b/.test(s) ? seconds(s) : null; if (n !== null) return T("timer.set", { seconds: n }); const c = clockTime(s.replace(/^.*?\b(?:for|at)\b/, "")); return c && T("alarm.set", c); }],
  [new RegExp(`^(?:turn|switch) (?:on|off)(?: (?:the|my))? (${PAGES})$|^(?:turn|switch)(?: (?:the|my))? (${PAGES}) (?:on|off)$`), (m) => T("settings.open", { page: page(m[1] ?? m[2]) })],
  [new RegExp(`^(?:open|show|go to)(?: (?:the|my|me))*(?: phone)? (${PAGES}) settings$`), (m) => T("settings.open", { page: page(m[1]) })],
  [/^(?:open|show)(?: (?:the|my))? (?:phone|android|system|device) settings$/, () => T("settings.open", { page: "all" })],
  [/\b(?:what happened to|what's wrong with|diagnose|check|how is|how's)\b.*\bphone\b/, () => T("system.status")],
  [/^lock(?: (?:the|my|this))?(?: phone)?$/, () => T("power.lock")],
  [/^(?:shut down|power off|turn off|restart|reboot)(?: (?:the|my|this))? phone$/, () => T("power.shutdown")],
];
const page = (s: string) => (/wi/.test(s) ? "wifi" : /air|flight|aero/.test(s) ? "airplane" : /mobile/.test(s) ? "data" : s.replace(/^app$/, "apps"));

const APPROVE = /^(?:(?:yes|yeah|yep|sure|okay|ok|alright|correct|affirmative)\b.*|(?:do it|go ahead|go for it|approve(?:d)?|confirm(?:ed)?|proceed|start it|just go ahead|print it|make it so|please do|absolutely)\b.*)$/;
const REJECT = /^(?:(?:no|nope|nah|negative)\b.*|(?:cancel|stop|don't|do not|abort|reject|deny|never ?mind|forget it|leave it)\b.*)$/;

export function parse(text: string, opts: { pending?: boolean; phone?: boolean } = {}): Parsed {
  const raw = text.toLowerCase().replace(/[.,!?]+/g, " ").replace(/\s+/g, " ").trim();
  const s = clean(text);
  if (!s && !raw) return { kind: "greeting" };
  if (opts.pending) {
    // While a question is open, refusal wins over approval: "no, don't do it" contains "do it".
    if (REJECT.test(raw) || /\b(?:don't|do not|cancel|never ?mind)\b/.test(raw)) return { kind: "reject", text: s };
    if (APPROVE.test(raw) || APPROVE.test(s)) return { kind: "approve", text: s };
  }
  if (/^(?:stop|quiet|be quiet|silence|shush|enough|stop talking|shut up|cancel|never ?mind)$/.test(s)) return { kind: "stop" };
  const single = (x: string) => opts.phone ? find(x, PHONE) ?? find(x, RULES) : find(x, DESKTOP) ?? find(x, RULES) ?? find(x, DESKTOP_LAST), one = single(s);
  // Several commands in one breath: only when every part is understood.
  const parts = s.split(/\s*(?:\band then\b|\bthen\b|\band\b|\bafter that\b)\s*/).map(clean).filter(Boolean);
  // "one hour and twenty minutes" is one length of time, not two commands.
  const length = !!one && "tool" in one && one.tool === "timer.set" && parts.slice(1).some((x) => /^[\w -]*\b(?:half|hours?|minutes?|mins?|seconds?|secs?)$/.test(x) && !find(x, PHONE));
  if (parts.length > 1 && parts.length <= 4 && !length) {
    // "open Chrome and Spotify": the second part borrows the verb.
    let verb = "";
    const rs = parts.map((p) => { const v = p.match(/^(open|launch|start|close|quit)\b/)?.[1]; if (v) { verb = v; return single(p); } return single(p) ?? (verb ? single(`${verb} ${p}`) : null); });
    if (rs.every((r) => r && "tool" in r) && !(one && "tool" in one && ["text.type", "web.search"].includes(one.tool))) return { kind: "tools", intents: rs as Intent[] };
  }
  if (one) return "tool" in one ? { kind: "tools", intents: [one] } : one;
  return { kind: "unknown", text: text.trim() };
}
function find(s: string, rules: Rule[]): Intent | Parsed | null {
  for (const [re, f] of rules) { const m = s.match(re); if (m) { const r = f(m, s); if (r) return r; } }
  return null;
}
