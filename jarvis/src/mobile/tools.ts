// The complete list of things JARVIS can do on a phone. As on the computer: if it is not here, it cannot be done.
import { z } from "zod";
import type { Outcome, Tool } from "../core/engine";
import { clockTool } from "../core/clock";
import { best } from "../core/match";
import type { Device, SettingsPage } from "./device";

const tool = <A,>(t: Tool<A>): Tool<A> => t, none = z.object({}), pct = z.number().min(0).max(100), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (say: string, verified: boolean, data?: unknown): Outcome => ({ ok: true, verified, say, data }), fail = (say: string, data?: unknown): Outcome => ({ ok: false, verified: false, say, data });
async function until<T>(f: () => Promise<T | null | false>, ms: number): Promise<T | null> { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) return null; await sleep(120); } }
export const span = (s: number) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60, p = (n: number, w: string) => (n ? `${n} ${w}${n > 1 ? "s" : ""}` : ""); const l = [p(h, "hour"), p(m, "minute"), p(x, "second")].filter(Boolean); return l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0] ?? ""; };
export const at = (h: number, m: number) => `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
const PAGES = ["all", "wifi", "bluetooth", "sound", "display", "battery", "location", "airplane", "data", "storage", "security", "apps", "date", "language"] as const;
const PAGE: Record<SettingsPage, string> = { all: "phone settings", wifi: "Wi-Fi settings", bluetooth: "Bluetooth settings", sound: "sound settings", display: "display settings", battery: "battery settings", location: "location settings", airplane: "aeroplane mode settings", data: "mobile data settings", storage: "storage settings", security: "security settings", apps: "app settings", date: "date settings", language: "language settings" };

export function buildPhoneTools(d: Device): Tool[] {
  const shared: Tool[] = [
    clockTool as Tool,
    tool({ name: "system.status", description: "Read the phone's battery, memory, storage, network and uptime.", schema: none, readOnly: true, risk: 1, title: () => "Read phone status", run: async () => {
      const s = await d.stats(), b = s.power?.battery; const f = [b ? `Battery at ${b.percent} percent${b.charging ? " and charging" : ""}` : "", s.memTotalGB ? `memory ${s.memUsedGB} of ${s.memTotalGB} gigabytes` : "", s.disk ? `${Math.round(s.disk.freeGB)} gigabytes of storage free` : "", s.network.connected ? `connected${s.network.interfaces[0] ? ` by ${s.network.interfaces[0]}` : ""}` : "no network connection"].filter(Boolean).join(", "); return ok(`${f[0].toUpperCase()}${f.slice(1)}.`, true, s); } }),
    tool({ name: "web.search", description: "Open a web search in the phone's browser.", schema: z.object({ query: z.string().trim().min(1).max(300) }), risk: 1, title: (a) => `Search the web for “${a.query}”`, run: async (a) => ((await d.openUrl(`https://www.google.com/search?q=${encodeURIComponent(a.query)}`)) ? ok(`Searching for ${a.query}.`, false) : fail("The browser blocked the new page. Allow pop-ups for this site, or type the command instead of saying it.")) }),
    tool({ name: "web.open", description: "Open an https address in the phone's browser.", schema: z.object({ url: z.url({ protocol: /^https$/ }).max(2000) }), risk: 1, title: (a) => `Open ${new URL(a.url).hostname}`, run: async (a) => ((await d.openUrl(a.url)) ? ok(`Opening ${new URL(a.url).hostname}.`, false) : fail("The browser blocked the new page.")) }),
    tool({ name: "web.open_browser", description: "Open the web browser.", schema: none, risk: 1, title: () => "Open the browser", run: async () => ((await d.openUrl("https://www.google.com/")) ? ok("Opening your browser.", false) : fail("The browser blocked the new page.")) }),
  ];
  const n = d.native; if (!n) return shared;
  const setVolume = async (level: number): Promise<Outcome> => {
    const before = await n.getVolume(); if (before.muted && level > 0) await n.setMuted(false); await n.setVolume(level); const after = await n.getVolume();
    // Phones have a limited number of volume steps, so the nearest one counts.
    return Math.abs(after.level - level) <= 50 / after.steps + 1 ? ok(`Volume is at ${after.level} percent.`, true, { before, after }) : fail(`I asked for ${level} percent, but the phone reports ${after.level}. Do Not Disturb can cause that.`, { before, after });
  };
  const setBrightness = async (level: number): Promise<Outcome> => {
    const b = await n.getBrightness(); if (!b.allowed) { await n.askBrightness(); return fail("Android needs your permission for that. Switch on “Allow modifying system settings” on the page I've opened, then ask me again."); }
    await n.setBrightness(level); const a = await until(async () => { const x = await n.getBrightness(); return Math.abs(x.level - level) <= 2 && x; }, 1500);
    return a ? ok(`Brightness is at ${a.level} percent.${b.auto ? " I turned automatic brightness off for that." : ""}`, true, a) : fail("The screen didn't take the new brightness.");
  };
  return [...shared,
    tool({ name: "volume.get", description: "Read the media volume.", schema: none, readOnly: true, risk: 1, title: () => "Read volume", run: async () => { const v = await n.getVolume(); return ok(`Volume is at ${v.level} percent${v.muted ? ", muted" : ""}.`, true, v); } }),
    tool({ name: "volume.set", description: "Set the media volume to a percentage.", schema: z.object({ level: pct }), risk: 1, title: (a) => `Set volume to ${Math.round(a.level)}%`, run: (a) => setVolume(Math.round(a.level)) }),
    tool({ name: "volume.change", description: "Raise or lower the media volume by percentage points.", schema: z.object({ delta: z.number().min(-100).max(100) }), risk: 1, title: (a) => `${a.delta >= 0 ? "Raise" : "Lower"} volume by ${Math.abs(a.delta)}%`, run: async (a) => {
      const v = await n.getVolume(); if ((a.delta > 0 && v.level === 100) || (a.delta < 0 && v.level === 0)) return ok(v.level ? "Volume is already at maximum." : "Volume is already at zero.", true, { before: v, after: v });
      // Never less than one real step, or a small request would do nothing.
      const step = 100 / v.steps; return setVolume(Math.max(0, Math.min(100, Math.round(v.level + Math.sign(a.delta) * Math.max(Math.abs(a.delta), step))))); } }),
    tool({ name: "volume.mute", description: "Mute or unmute media sound.", schema: z.object({ muted: z.boolean() }), risk: 1, title: (a) => (a.muted ? "Mute sound" : "Unmute sound"), run: async (a) => { await n.setMuted(a.muted); const v = await n.getVolume(); return v.muted === a.muted ? ok(a.muted ? "Muted." : `Sound is back on at ${v.level} percent.`, true, v) : fail("The mute setting didn't change."); } }),
    tool({ name: "brightness.get", description: "Read screen brightness.", schema: none, readOnly: true, risk: 1, title: () => "Read brightness", run: async () => { const b = await n.getBrightness(); return ok(`Brightness is at ${b.level} percent${b.auto ? ", set automatically" : ""}.`, true, b); } }),
    tool({ name: "brightness.set", description: "Set screen brightness to a percentage.", schema: z.object({ level: pct }), risk: 1, title: (a) => `Set brightness to ${Math.round(a.level)}%`, run: (a) => setBrightness(Math.max(1, Math.round(a.level))) }),
    tool({ name: "brightness.change", description: "Raise or lower screen brightness by percentage points.", schema: z.object({ delta: z.number().min(-100).max(100) }), risk: 1, title: (a) => `${a.delta >= 0 ? "Raise" : "Lower"} brightness`, run: async (a) => { const b = await n.getBrightness(); return setBrightness(Math.max(5, Math.min(100, b.level + a.delta))); } }),
    tool({ name: "torch.set", description: "Turn the flashlight on or off.", schema: z.object({ on: z.boolean() }), risk: 1, title: (a) => `Turn the flashlight ${a.on ? "on" : "off"}`, run: async (a) => {
      if (!(await n.getTorch()).available) return fail("This phone has no flashlight I can control."); try { await n.setTorch(a.on); } catch { return fail("The flashlight is busy. Many phones can't use it while the camera is on."); }
      return (await until(async () => (await n.getTorch()).on === a.on, 1500)) ? ok(`Flashlight ${a.on ? "on" : "off"}.`, true) : fail("The flashlight didn't change."); } }),
    tool({ name: "app.list", description: "List installed apps.", schema: none, readOnly: true, untrusted: true, risk: 1, title: () => "List apps", run: async () => { const a = await n.apps(); return ok(`${a.length} apps found.`, true, a.map((x) => x.name)); } }),
    tool({ name: "app.launch", description: "Open an installed app by its name.", schema: z.object({ name: z.string().trim().min(1).max(100) }), risk: 1, title: (a) => `Open ${a.name}`, run: async (a) => { const m = best(a.name, await n.apps(), (x) => x.name, 0.72); if (!m) return fail(`I can't find an app called ${a.name}.`); return (await n.launch(m.item.id)) ? ok(`${m.item.name} is open.`, true, m.item) : ok(`I asked Android to open ${m.item.name}, but I can't see that it did.`, false, m.item); } }),
    tool({ name: "media.control", description: "Send a media key: play_pause, next, previous or stop.", schema: z.object({ action: z.enum(["play_pause", "next", "previous", "stop"]) }), risk: 1, title: (a) => `Media: ${a.action.replace("_", "/")}`, run: async (a) => {
      const was = await n.playing(); await n.media(a.action); if (a.action === "next" || a.action === "previous") return ok("Sent to your music app.", false);
      const want = a.action === "play_pause" ? !was : false, now = await until(async () => (await n.playing()) === want, 2500); return now ? ok(want ? "Playing." : "Paused.", true) : ok("Sent, but nothing responded. Open your music app first.", false); } }),
    tool({ name: "timer.set", description: "Start a countdown timer in the phone's Clock app.", schema: z.object({ seconds: z.number().int().min(1).max(86400) }), risk: 1, title: (a) => `Timer for ${span(a.seconds)}`, run: async (a) => { await n.timer(a.seconds); return ok(`I've asked your Clock app for a timer of ${span(a.seconds)}.`, false); } }),
    tool({ name: "alarm.set", description: "Set an alarm in the phone's Clock app for the next time the clock shows this 24-hour time.", schema: z.object({ hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59) }), risk: 1, title: (a) => `Alarm for ${at(a.hour, a.minute)}`, run: async (a) => { await n.alarm(a.hour, a.minute); return ok(`I've asked your Clock app for an alarm at ${at(a.hour, a.minute)}.`, false); } }),
    tool({ name: "settings.open", description: "Open a page of the phone's settings. Android lets only the user change most of them.", schema: z.object({ page: z.enum(PAGES) }), risk: 1, title: (a) => `Open ${PAGE[a.page]}`, run: async (a) => { await n.settings(a.page); return ok(a.page === "all" ? "Here are your phone settings." : `Android leaves that switch to you. I've opened ${PAGE[a.page]}.`, false); } }),
  ];
}

const ANDROID: [RegExp, string][] = [
  [/^power\.lock/, "Android doesn't let an app like me lock the phone. The power button does that."], [/^power\./, "Android doesn't let apps switch the phone off, restart it or put it to sleep. Hold the power button for that."],
  [/^screen\./, "Android doesn't let me take screenshots of other apps. Press power and volume down together."], [/^(?:app\.close|window\.)/, "Android doesn't let one app see or close another. Swipe it away from your recent apps."],
  [/^(?:keys|text)\./, "Android doesn't let me press keys or type in other apps."],
];
/** Why this device can't do something JARVIS knows about from the computer. Null when it can. */
export function unavailable(tools: Tool[], kind: Device["kind"]) {
  const has = new Set(tools.map((t) => t.name)), app = /^(?:volume|brightness|torch|app\.launch|app\.list|media|timer|alarm|settings)/;
  return (name: string) => has.has(name) ? null : kind === "web" && app.test(name) ? "A web page isn't allowed to control that. The JARVIS app for Android can." : ANDROID.find(([r]) => r.test(name))?.[1] ?? "That one is for the Windows version. There are no projects, folders or workspaces for me to open here.";
}
