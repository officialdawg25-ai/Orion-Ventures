// The complete list of things the assistant can do. If it is not here, it cannot be done.
import { z } from "zod";
import path from "node:path";
import { mkdir, stat } from "node:fs/promises";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { KEYS, type Host, type KeyName, type WindowInfo } from "../core/host";
import type { Outcome, Tool } from "../core/engine";
import { clockTool } from "../core/clock";
import { best, norm, similarity } from "../core/match";
import type { Settings } from "../core/settings";
import { WINDOWS_PAGES, type WindowsPage } from "../core/winsettings";
import { HARMLESS, type Device, type Devices, type Kind } from "./devices";
import type { GitHub, Repo } from "./github";
import { EXECUTABLE, findProjects, plainName, type FileHit, type Files, type Project } from "./files";
import type { Telemetry } from "./telemetry";

export type Deps = {
  host: Host; files: Files; telemetry: Telemetry; settings: () => Settings;
  openPath: (p: string) => Promise<string>; openUrl: (u: string) => Promise<void>; trash: (p: string) => Promise<void>;
  screenshotDir: string; devices: Devices; github: GitHub; openSettings: (address: string) => Promise<void>; update: () => Promise<{ version: string; url: string; newer: boolean } | null>; projectRoots: () => string[]; ownPid: number;
};
const tool = <A,>(t: Tool<A>): Tool<A> => t;
const none = z.object({});
const ok = (say: string, verified: boolean, data?: unknown): Outcome => ({ ok: true, verified, say, data });
const fail = (say: string, data?: unknown): Outcome => ({ ok: false, verified: false, say, data });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => Promise<T | null | undefined | false>, ms: number, step = 250): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) return null; await sleep(step); }
}
const pct = z.number().min(0).max(100);
const nm = z.string().trim().min(1).max(100);
const label = (w: WindowInfo) => (w.title.length > 50 ? `${w.title.slice(0, 47)}…` : w.title) || w.app;

export function buildTools(d: Deps): { tools: Tool[]; dispose: () => void; projects: () => Promise<Project[]> } {
  const { host: h } = d;
  let results: FileHit[] = [];
  // What an approval showed is what gets acted on, even if the search results, the front window or the device list change before the answer.
  const pins = new WeakMap<object, unknown>();
  const pin = async <T,>(a: object, find: () => T | Promise<T>): Promise<T> => { if (!pins.has(a)) pins.set(a, await find()); return pins.get(a) as T; };
  const running = new Map<string, ChildProcess>();
  let cache: { at: number; list: Project[] } | null = null;
  const projects = async () => { if (!cache || Date.now() - cache.at > 30000) cache = { at: Date.now(), list: await findProjects(d.projectRoots(), d.settings().projects) }; return cache.list; };
  const project = async (n?: string) => {
    const l = await projects();
    if (!l.length) throw new Error("I haven't found any projects. Add a project folder in settings");
    if (!n) { if (l.length === 1) return l[0]; throw new Error(`Which one? I know ${l.slice(0, 4).map((p) => p.name).join(", ")}`); }
    const m = best(n, l, (p) => p.name); if (!m) throw new Error(`I can't find a project called ${n}`); return m.item;
  };
  // The assistant's own windows are never a target.
  const windows = async () => (await h.windows()).filter((w) => w.pid !== d.ownPid);
  const win = async (n?: string): Promise<WindowInfo> => {
    const ws = await windows();
    if (!n) { const a = ws.find((w) => w.active) ?? ws.find((w) => !w.minimized); if (!a) throw new Error("There's no active window"); return a; }
    const m = best(n, ws, (w) => w.app) ?? ws.map((w) => ({ item: w, score: norm(w.title).includes(norm(n)) ? 0.9 : similarity(n, w.title) })).filter((x) => x.score >= 0.7).sort((a, b) => b.score - a.score)[0];
    if (!m) throw new Error(`I don't see ${n} open`); return m.item;
  };
  const still = async (w: WindowInfo) => { const x = (await windows()).find((y) => y.id === w.id); if (!x) throw new Error(`${w.app} isn't open any more`); return x; };
  const setVolume = async (level: number): Promise<Outcome> => {
    const before = await h.getVolume(); if (!before.available) return fail("This computer has no audio output I can control.");
    await h.setVolume(level); if (before.muted && level > 0) await h.setMuted(false);
    const after = await h.getVolume();
    return Math.abs(after.level - level) <= 2 ? ok(`Volume is at ${after.level} percent.`, true, { before, after }) : fail(`I asked for ${level} percent, but the system reports ${after.level}.`, { before, after });
  };
  const setBrightness = async (level: number): Promise<Outcome> => {
    const b = await h.getBrightness(); if (!b.available) return fail("This display doesn't let software change its brightness.");
    await h.setBrightness(level);
    const a = await until(async () => { const x = await h.getBrightness(); return Math.abs(x.level - level) <= 5 ? x : null; }, 1500);
    return a ? ok(`Brightness is at ${a.level} percent.`, true, a) : fail("The display didn't take the new brightness.");
  };
  const launch = async (name: string, args: string[] = []): Promise<Outcome> => {
    const apps = await h.apps(); const m = best(name, apps, (a) => a.name, 0.72);
    if (!m) return fail(`I can't find an application called ${name}.`);
    const before = new Set((await windows()).map((w) => w.id)), procs = new Set((await h.processes()).map((p) => p.pid));
    await h.launch(m.item.id, args);
    const hit = await until(async () => {
      const ws = await windows();
      const fresh = ws.find((w) => !before.has(w.id)); if (fresh) return fresh;
      const existing = ws.find((w) => w.active && (similarity(m.item.name, w.app) > 0.7 || norm(w.title).includes(norm(m.item.name)))); return existing ?? null;
    }, 10000);
    if (hit) return ok(`${m.item.name} is open.`, true, { app: m.item.name, window: hit });
    const p = (await h.processes()).find((x) => !procs.has(x.pid) && similarity(m.item.name, x.name) > 0.7);
    return p ? ok(`${m.item.name} has started, but I don't see its window yet.`, true, { pid: p.pid }) : ok(`I asked Windows to start ${m.item.name}, but I can't see it yet.`.replace("Windows", h.platform === "windows" ? "Windows" : "the system"), false);
  };
  const power = (a: "sleep" | "shutdown" | "restart", title: string, word: string, say: string) => tool({
    name: `power.${a}`, description: `${title}. High risk: the user must confirm explicitly.`, schema: none, risk: 3, title: () => title, confirmWord: word,
    preview: async () => { const n = (await windows()).length; return n ? `${n} window${n === 1 ? " is" : "s are"} open. Unsaved work could be lost.` : "No windows are open."; },
    run: async () => { await h.powerAction(a); return ok(say, false); },
  });
  const hit = (i: number) => { const f = results[i - 1]; if (!f) throw new Error("There's no search result at that position"); return f; };
  const openHit = async (f: { path: string; name: string; isDir?: boolean }) => {
    const p = await d.files.guard(f.path);
    if (!f.isDir && EXECUTABLE.test(p)) return fail("That file is a program, and I don't run programs found in a search.");
    const e = await d.openPath(p); return e ? fail(`${f.name} wouldn't open: ${e}`) : ok(`Opening ${f.name}.`, false, { path: p });
  };
  const AUDIO = /\.(mp3|m4a|aac|wav|flac|ogg|opus|wma|m3u8?|pls|wpl|zpl)$/i;
  const openMusic = async (m: string): Promise<Outcome> => {
    if (/^https:\/\//i.test(m)) { await d.openUrl(new URL(m).href); return ok("", false, { url: m }); }
    const p = path.isAbsolute(m) ? await d.files.guard(m) : (await d.files.search(m)).find((x) => AUDIO.test(x.name))?.path; if (!p) return fail(`I can't find ${m} in your folders.`); if (!AUDIO.test(p)) return fail("Your chosen music isn't a sound file or a playlist.");
    const e = await d.openPath(p); return e ? fail(`Your music wouldn't open: ${e}`) : ok("", false, { path: p });
  };
  // ---- connected devices
  const SWITCHED: Kind[] = ["light", "switch", "fan", "media_player", "cover"], STARTED: Kind[] = ["scene", "button", "script"], ALL: Kind[] = [...SWITCHED, ...STARTED, "climate", "sensor"];
  const care = (n: string, k: Kind[]) => { const x = d.devices.peek(n, k); return x && HARMLESS.has(x.kind) ? 1 : 2; };
  const isOn = (x: Device) => !["off", "closed", "closing", "unavailable", "unknown", "standby"].includes(x.state);
  /** The device that was named, or shown in the approval, as it is now. One that turns out to need approval is not touched without it. */
  const device = async (a: { name: string }, k: Kind[]): Promise<Device> => {
    const p = await pin(a, async () => { const seen = d.devices.peek(a.name, k), x = await d.devices.find(a.name, k); if (seen && HARMLESS.has(seen.kind) && !HARMLESS.has(x.kind)) throw new Error("Your devices have changed. Please ask me again"); return x; });
    const x = await d.devices.state(p.id); if (!x) throw new Error(`${p.name} isn't there any more`); return x;
  };
  const setDevice = async (a: { name: string; on?: boolean; level?: number }): Promise<Outcome> => {
    const x = await device(a, SWITCHED), on = a.on ?? (a.level ?? 1) > 0; if (x.state === "unavailable") return fail(`${x.name} isn't answering.`);
    if (a.level !== undefined && on && !["light", "fan", "media_player"].includes(x.kind)) return fail(`${x.name} can only be on or off.`);
    if (x.kind === "cover") await d.devices.call("cover", on ? "open_cover" : "close_cover", x.id);
    else if (a.level !== undefined && on) await (x.kind === "light" ? d.devices.call("light", "turn_on", x.id, { brightness_pct: a.level }) : x.kind === "fan" ? d.devices.call("fan", "set_percentage", x.id, { percentage: a.level }) : d.devices.call("media_player", "volume_set", x.id, { volume_level: a.level / 100 }));
    else await d.devices.call(x.kind, on ? "turn_on" : "turn_off", x.id);
    const now = await until(async () => { const y = await d.devices.state(x.id); return y && isOn(y) === on && (a.level === undefined || !on || (y.level !== null && Math.abs(y.level - a.level) <= 4)) ? y : null; }, 5000, 400);
    return now ? ok(x.kind === "cover" ? `${x.name}: ${now.state}.` : a.level !== undefined && on ? `${x.name} is at ${now.level} percent.` : `${x.name} is ${on ? "on" : "off"}.`, true, now) : fail(`I asked, but ${x.name} didn't change.`);
  };
  // ---- GitHub
  let ghRepos: { at: number; list: Repo[] } = { at: 0, list: [] };
  const repo = async (n?: string): Promise<Repo> => {
    const own = (await projects()).filter((p) => p.remote).map((p) => ({ name: p.remote!.split("/")[1], full: p.remote! })), spoken = (r: Repo) => r.name.replace(/[-_]/g, " ").trim(), owner = d.settings().githubOwner;
    if (!n) { if (own.length === 1) return own[0]; throw new Error("Which repository"); }
    let m = best(n, own, spoken); if (!m && (owner || d.github.signedIn)) { if (Date.now() - ghRepos.at > 60000) ghRepos = { at: Date.now(), list: await d.github.repos(owner) }; m = best(n, ghRepos.list, spoken); }
    if (!m) throw new Error(`I can't find a repository called ${n}.${owner || own.length || d.github.signedIn ? "" : " Add your GitHub account name in settings"}`); return m.item;
  };
  const known = ["downloads", "documents", "desktop", "pictures", "music", "videos", "home"] as const;

  const tools: Tool[] = [
    tool({ name: "volume.get", description: "Read the system volume.", schema: none, readOnly: true, risk: 1, title: () => "Read volume", run: async () => { const v = await h.getVolume(); return v.available ? ok(`Volume is at ${v.level} percent${v.muted ? ", muted" : ""}.`, true, v) : fail("This computer has no audio output I can read."); } }),
    tool({ name: "volume.set", description: "Set the system volume to an exact percentage.", schema: z.object({ level: pct }), risk: 1, title: (a) => `Set volume to ${a.level}%`, run: (a) => setVolume(Math.round(a.level)) }),
    tool({ name: "volume.change", description: "Raise or lower the system volume by a number of percentage points.", schema: z.object({ delta: z.number().min(-100).max(100) }), risk: 1, title: (a) => `${a.delta >= 0 ? "Raise" : "Lower"} volume by ${Math.abs(a.delta)}%`,
      run: async (a) => { const v = await h.getVolume(); if (!v.available) return fail("This computer has no audio output I can control."); const o = await setVolume(Math.max(0, Math.min(100, Math.round(v.level + a.delta)))); return o.ok && v.level === (o.data as any).after.level && v.level % 100 === 0 ? { ...o, say: v.level ? "Volume is already at maximum." : "Volume is already at zero." } : o; } }),
    tool({ name: "volume.mute", description: "Mute or unmute system sound.", schema: z.object({ muted: z.boolean() }), risk: 1, title: (a) => (a.muted ? "Mute sound" : "Unmute sound"), run: async (a) => { if (!(await h.getVolume()).available) return fail("This computer has no audio output I can control."); await h.setMuted(a.muted); const v = await h.getVolume(); return v.muted === a.muted ? ok(a.muted ? "Muted." : `Sound is back on at ${v.level} percent.`, true, v) : fail("The mute setting didn't change."); } }),
    tool({ name: "brightness.get", description: "Read display brightness.", schema: none, readOnly: true, risk: 1, title: () => "Read brightness", run: async () => { const b = await h.getBrightness(); return b.available ? ok(`Brightness is at ${b.level} percent.`, true, b) : fail("This display doesn't report its brightness."); } }),
    tool({ name: "brightness.set", description: "Set display brightness to a percentage.", schema: z.object({ level: pct }), risk: 1, title: (a) => `Set brightness to ${a.level}%`, run: (a) => setBrightness(a.level) }),
    tool({ name: "brightness.change", description: "Raise or lower display brightness by percentage points.", schema: z.object({ delta: z.number().min(-100).max(100) }), risk: 1, title: (a) => `${a.delta >= 0 ? "Raise" : "Lower"} brightness`, run: async (a) => { const b = await h.getBrightness(); return b.available ? setBrightness(Math.max(5, Math.min(100, b.level + a.delta))) : fail("This display doesn't let software change its brightness."); } }),

    tool({ name: "app.list", description: "List installed applications.", schema: none, readOnly: true, untrusted: true, risk: 1, title: () => "List applications", run: async () => { const a = await h.apps(); return ok(`${a.length} applications found.`, true, a.map((x) => x.name)); } }),
    tool({ name: "app.launch", description: "Open an installed application by its name.", schema: z.object({ name: nm }), risk: 1, title: (a) => `Open ${a.name}`, run: (a) => launch(a.name) }),
    tool({ name: "app.close", description: "Ask an application window to close. Without a name, closes the active window. Never force-quits.", schema: z.object({ name: nm.optional() }), risk: 2, title: (a) => `Close ${a.name ?? "the active window"}`,
      preview: async (a) => `${label(await pin(a, () => win(a.name)))}. Any unsaved work will prompt you.`,
      run: async (a) => { const w = await pin(a, () => win(a.name)); await still(w); await h.closeWindow(w.id); const gone = await until(async () => !(await h.windows()).some((x) => x.id === w.id), 4000); return gone ? ok(`Closed ${w.app}.`, true) : fail(`${w.app} is still open. It may be asking about unsaved work.`); } }),
    tool({ name: "window.list", description: "List open windows.", schema: none, readOnly: true, untrusted: true, risk: 1, title: () => "List open windows", run: async () => { const w = await windows(); const names = [...new Set(w.map((x) => x.app))]; return ok(w.length ? `You have ${w.length} window${w.length > 1 ? "s" : ""} open: ${names.slice(0, 6).join(", ")}.` : "No windows are open.", true, w); } }),
    tool({ name: "window.focus", description: "Switch to an open window by application name or title. Opens the application when it is not running.", schema: z.object({ name: nm }), risk: 1, title: (a) => `Switch to ${a.name}`,
      run: async (a) => { let w: WindowInfo; try { w = await win(a.name); } catch { return launch(a.name); } await h.focusWindow(w.id); const now = await until(async () => (await h.windows()).find((x) => x.id === w.id && x.active), 2000); return now ? ok(`${w.app} is in front.`, true, now) : fail(`I couldn't bring ${w.app} to the front.`); } }),
    tool({ name: "window.state", description: "Minimize, maximize or restore a window. Without a name, the active window.", schema: z.object({ state: z.enum(["minimize", "maximize", "restore"]), name: nm.optional() }), risk: 1, title: (a) => `${a.state[0].toUpperCase()}${a.state.slice(1)} ${a.name ?? "the active window"}`,
      run: async (a) => { const w = await win(a.name); await h.setWindowState(w.id, a.state); const m = await until(async () => (await h.windows()).find((x) => x.id === w.id && (a.state === "minimize" ? x.minimized : a.state === "maximize" ? x.maximized : !x.minimized && !x.maximized)), 1500), word = { minimize: "minimised", maximize: "maximised", restore: "back to its normal size" }[a.state]; return m ? ok(`${w.app} is ${word}.`, true) : fail(`${w.app} didn't change size.`); } }),

    tool({ name: "screen.screenshot", description: "Save a screenshot of the main display to the Pictures folder.", schema: none, risk: 1, title: () => "Take a screenshot",
      run: async () => { await mkdir(d.screenshotDir, { recursive: true }); const p = path.join(d.screenshotDir, `Screenshot ${new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)}.png`); await h.screenshot(p); const s = await stat(p).catch(() => null); return s && s.size > 500 ? ok("Screenshot saved to your Pictures folder.", true, { path: p, sizeKB: Math.round(s.size / 1024) }) : fail("The screenshot file wasn't created."); } }),
    tool({ name: "media.control", description: "Pause, or send a media key: play_pause, next, previous or stop. To start music, use media.play.", schema: z.object({ action: z.enum(["play_pause", "pause", "next", "previous", "stop"]) }), risk: 1, title: (a) => `Media: ${a.action.replace("_", "/")}`, run: async (a) => {
      const was = await h.playing(); if ((a.action === "pause" || a.action === "stop") && was === false) return ok("Nothing is playing.", true); await h.media(a.action === "pause" ? "play_pause" : a.action);
      if (was === null || a.action === "next" || a.action === "previous") return ok("Sent to your media player.", false);
      const want = a.action === "play_pause" && !was; return (await until(async () => (await h.playing()) === want, 3000)) ? ok(want ? "Playing." : "Paused.", true) : ok(want ? "Sent, but nothing started. Open your music player first." : "Sent, but I can still hear sound.", false); } }),
    tool({ name: "media.play", description: "Start music. chosen = the music the user selected in settings; otherwise continue whatever was playing.", schema: z.object({ chosen: z.boolean().default(false) }), risk: 1, title: (a) => (a.chosen ? "Play your music" : "Play"), run: async (a) => {
      const was = await h.playing(), m = d.settings().music, heard = (ms: number) => until(async () => (await h.playing()) === true, ms); if (was && !a.chosen) return ok("It's already playing.", true);
      if (!a.chosen) { await h.media("play_pause"); if (was === null) return ok("Sent to your media player.", false); if (await heard(3000)) return ok("Playing.", true); if (!m) return ok("Sent, but nothing started. Open your music player, or choose your music in settings.", false); }
      if (!m) return fail("You haven't chosen your music yet. Add a song, a playlist file or a link in settings.");
      const o = await openMusic(m); if (!o.ok) return o; if (was) return ok("I've opened your music.", false);
      return (await heard(12000)) ? ok("Your music is playing.", true, o.data) : ok("I've opened your music, but I don't hear it yet. You may need to press play.", false, o.data); } }),
    tool({ name: "keys.press", description: "Press one approved shortcut in the active window (tabs, navigation, editing).", schema: z.object({ key: z.enum(KEYS) }), risk: 1, title: (a) => `Press ${a.key.replace(/_/g, " ")}`, run: async (a) => {
      // A browser's window carries the name of the tab in front, so a change of tab can be seen.
      const tab = /_tab$/.test(a.key), was = tab ? await win().catch(() => null) : null; await h.key(a.key as KeyName); if (!was) return ok("Done.", false);
      const now = await until(async () => { const w = (await windows()).find((x) => x.id === was.id); return (!w || w.title !== was.title) && { title: w?.title ?? null }; }, 1500, 150); return now ? ok("Done.", true, now) : ok("Sent, but I can't see a different tab.", false); } }),
    tool({ name: "text.type", description: "Type text into the active window. Never presses Enter.", schema: z.object({ text: z.string().min(1).max(2000).transform((t) => t.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")) }), risk: 2, title: () => "Type text", preview: async (a) => `“${a.text.slice(0, 160)}” into ${label(await pin(a, () => win()))}`, run: async (a) => { const w = await pin(a, () => win()); if (!(await still(w)).active) { await h.focusWindow(w.id); if (!(await until(async () => (await h.windows()).find((x) => x.id === w.id && x.active), 2000))) return fail(`${w.app} isn't in front any more, so I typed nothing.`); } await h.typeText(a.text); return ok("Typed.", false); } }),

    tool({ name: "power.lock", description: "Lock the workstation.", schema: none, risk: 1, title: () => "Lock the computer", run: async () => { await h.powerAction("lock"); return ok("Locking.", false); } }),
    power("sleep", "Put the computer to sleep", "sleep", "Going to sleep."), power("shutdown", "Shut down the computer", "shut down", "Shutting down."), power("restart", "Restart the computer", "restart", "Restarting."),

    clockTool as Tool,
    tool({ name: "system.status", description: "Read live CPU, memory, disk, battery, network, uptime and temperature.", schema: none, readOnly: true, risk: 1, title: () => "Read system status",
      run: async () => { const s = await d.telemetry.read(); const b = s.power?.battery; return ok([`Processor at ${s.cpuPct ?? "an unknown"} percent`, `memory ${s.memUsedGB} of ${s.memTotalGB} gigabytes`, s.disk ? `${Math.round(s.disk.freeGB)} gigabytes free on disk` : "", b ? `battery ${b.percent} percent${b.charging ? " and charging" : ""}` : "", s.network.connected ? "" : "no network connection"].filter(Boolean).join(", ") + ".", true, s); } }),
    tool({ name: "system.processes", description: "List the processes using the most memory or CPU.", schema: z.object({ sort: z.enum(["memory", "cpu"]).default("memory") }), readOnly: true, untrusted: true, risk: 1, title: (a) => `Top processes by ${a.sort}`,
      run: async (a) => { const g = new Map<string, { name: string; memMB: number; cpu: number; count: number }>(); for (const p of await h.processes()) { const x = g.get(p.name) ?? { name: p.name, memMB: 0, cpu: 0, count: 0 }; x.memMB += p.memMB; x.cpu += p.cpu; x.count++; g.set(p.name, x); }
        const top = [...g.values()].sort((x, y) => (a.sort === "memory" ? y.memMB - x.memMB : y.cpu - x.cpu)).slice(0, 8).map((x) => ({ ...x, memMB: Math.round(x.memMB), cpu: Math.round(x.cpu * 10) / 10 }));
        const f = (x: (typeof top)[0]) => (a.sort === "memory" ? `${x.name} with ${x.memMB >= 1024 ? `${(x.memMB / 1024).toFixed(1)} gigabytes` : `${x.memMB} megabytes`}` : `${x.name} at ${x.cpu} percent`);
        return top.length ? ok(`${f(top[0])} is using the most ${a.sort === "memory" ? "memory" : "processor time"}${top[1] ? `, then ${f(top[1])}` : ""}.`, true, top) : fail("I couldn't read the process list."); } }),
    tool({ name: "system.diagnose", description: "Investigate the computer: load, memory, disk, battery, uptime and recent system error events.", schema: none, readOnly: true, untrusted: true, risk: 1, title: () => "Diagnose the computer",
      run: async () => {
        const [s, ps, ev] = [await d.telemetry.read(), await h.processes(), await h.events().catch(() => null)]; const f: string[] = [];
        const top = [...ps].sort((a, b) => b.memMB - a.memMB)[0], hot = [...ps].sort((a, b) => b.cpu - a.cpu)[0];
        if ((s.cpuPct ?? 0) > 85) f.push(`the processor is at ${s.cpuPct} percent, mostly ${hot?.name}`);
        if (s.memPct > 88) f.push(`memory is ${Math.round(s.memPct)} percent full, and ${top?.name} is the largest user`);
        if (s.disk && (s.disk.usedPct > 92 || s.disk.freeGB < 10)) f.push(`the system disk has only ${s.disk.freeGB} gigabytes free`);
        if (s.power?.battery && !s.power.battery.charging && s.power.battery.percent < 20) f.push(`the battery is down to ${s.power.battery.percent} percent`);
        if (!s.network.connected) f.push("there is no network connection");
        const crash = ev?.find((e) => e.id === 41 || e.id === 1001 || e.id === 6008);
        if (crash) f.push(`the system log shows an unexpected shutdown at ${new Date(crash.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`); else if (ev && ev.length > 5) f.push(`the system log has ${ev.length} errors in the last day, most recently from ${ev[0].source}`);
        if (s.uptimeH > 24 * 10) f.push(`it hasn't been restarted for ${Math.round(s.uptimeH / 24)} days`);
        return ok(f.length ? `I found ${f.length === 1 ? "one thing" : `${f.length} things`}: ${f.join("; ")}.` : `I don't see a problem. Processor ${s.cpuPct} percent, memory ${Math.round(s.memPct)} percent${ev ? "" : ". I couldn't read the system log"}.`, true, { stats: s, events: ev?.slice(0, 10) ?? null });
      } }),

    tool({ name: "files.search", description: "Search the user's document and project folders by name and, optionally, when the file was last changed.", schema: z.object({ query: z.string().max(100).default(""), when: z.enum(["today", "yesterday", "this_week", "last_week", "recently"]).optional() }), readOnly: true, untrusted: true, risk: 1, title: (a) => `Search files${a.query ? ` for ${a.query}` : ""}${a.when ? `, ${a.when.replace("_", " ")}` : ""}`,
      run: async (a) => { results = await d.files.search(a.query, a.when); return ok(results.length ? `I found ${results.length === 12 ? "at least 12" : results.length}. The ${a.query ? "best match" : "most recent"} is ${results[0].name}.` : "I didn't find anything matching.", true, results); } }),
    tool({ name: "files.open_result", description: "Open a file from the last search by position (1 = first, -1 = last).", schema: z.object({ index: z.number().int().min(-1).max(50).default(1) }), risk: 1, title: (a) => `Open result ${a.index}`, run: async (a) => { const f = a.index === -1 ? results.at(-1) : results[a.index - 1]; return f ? openHit(f) : fail("There's no result at that position. Search first."); } }),
    tool({ name: "files.open_folder", description: "Open a standard folder.", schema: z.object({ folder: z.enum(known) }), risk: 1, title: (a) => `Open ${a.folder}`, run: async (a) => { const p = d.files.folder(a.folder); if (!p) return fail("I don't know where that folder is."); const e = await d.openPath(p); return e ? fail(e) : ok(`Opening ${a.folder}.`, false); } }),
    tool({ name: "files.move", description: "Move a file from the last search to a standard folder. Never overwrites.", schema: z.object({ index: z.number().int().min(1).max(50), folder: z.enum(known) }), risk: 2, title: (a) => `Move a file to ${a.folder}`, preview: async (a) => { const f = await pin(a, () => hit(a.index)); return `${f.name} → ${a.folder}`; }, run: async (a) => { const f = await pin(a, () => hit(a.index)); const to = await d.files.move(f.path, a.folder); f.path = to; return (await stat(to).catch(() => null)) ? ok(`Moved ${f.name} to ${a.folder}.`, true, { to }) : fail("The file isn't where it should be."); } }),
    tool({ name: "files.copy", description: "Copy a file from the last search to a standard folder. Never overwrites.", schema: z.object({ index: z.number().int().min(1).max(50), folder: z.enum(known) }), risk: 2, title: (a) => `Copy a file to ${a.folder}`, preview: async (a) => { const f = await pin(a, () => hit(a.index)); return `${f.name} → ${a.folder}`; }, run: async (a) => { const f = await pin(a, () => hit(a.index)), to = await d.files.copy(f.path, a.folder), [x, y] = await Promise.all([stat(f.path), stat(to)]); return x.size === y.size ? ok(`Copied ${f.name} to ${a.folder}.`, true, { to }) : fail("The copy isn't complete."); } }),
    tool({ name: "files.rename", description: "Rename a file from the last search. Its type stays the same.", schema: z.object({ index: z.number().int().min(1).max(50), name: nm }), risk: 2, title: () => "Rename a file", preview: async (a) => `${(await pin(a, () => hit(a.index))).name} → ${plainName(a.name)}`, run: async (a) => { const f = await pin(a, () => hit(a.index)), old = f.path, to = await d.files.renameTo(old, a.name); f.path = to; f.name = path.basename(to); return (await stat(to).catch(() => null)) && !(await stat(old).catch(() => null)) ? ok(`It's now called ${f.name}.`, true, { to }) : fail("The name didn't change."); } }),
    tool({ name: "files.create_folder", description: "Create a new folder inside a standard folder.", schema: z.object({ name: nm, in: z.enum(["downloads", "documents", "desktop", "pictures", "music", "videos"]).default("documents") }), risk: 1, title: (a) => `Create the folder ${a.name}`, run: async (a) => { const p = await d.files.makeFolder(a.name, a.in); return (await stat(p).catch(() => null))?.isDirectory() ? ok(`The folder ${path.basename(p)} is in ${a.in}.`, true, { path: p }) : fail("The folder wasn't created."); } }),
    tool({ name: "files.delete", description: "Move a file from the last search to the Recycle Bin. High risk.", schema: z.object({ index: z.number().int().min(1).max(50) }), risk: 3, confirmWord: "delete", title: () => "Delete a file", preview: async (a) => { const f = await pin(a, () => hit(a.index)); await d.files.guard(f.path); return `${f.name} (to the Recycle Bin)`; }, run: async (a) => { const f = await pin(a, () => hit(a.index)); const p = await d.files.guard(f.path); await d.trash(p); return (await stat(p).catch(() => null)) ? fail(`${f.name} is still there.`) : ok(`${f.name} is in the Recycle Bin.`, true); } }),

    tool({ name: "web.open_browser", description: "Open the default web browser.", schema: none, risk: 1, title: () => "Open the browser", run: async () => { const b = new Set((await windows()).map((w) => w.id)); await d.openUrl("https://www.google.com/"); const w = await until(async () => (await windows()).find((x) => !b.has(x.id) || (x.active && /chrome|edge|firefox|brave|opera|browser/i.test(x.app))), 8000); return w ? ok("Your browser is open.", true, w) : ok("I asked the system to open your browser, but I can't see it yet.", false); } }),
    tool({ name: "web.search", description: "Open a web search in the user's browser.", schema: z.object({ query: z.string().trim().min(1).max(300) }), risk: 1, title: (a) => `Search the web for “${a.query}”`, run: async (a) => { await d.openUrl(`https://www.google.com/search?q=${encodeURIComponent(a.query)}`); return ok(`Searching for ${a.query}.`, false); } }),
    tool({ name: "web.open", description: "Open an https address in the user's browser.", schema: z.object({ url: z.url({ protocol: /^https$/ }).max(2000) }), risk: 1, title: (a) => `Open ${new URL(a.url).hostname}`, run: async (a) => { await d.openUrl(a.url); return ok(`Opening ${new URL(a.url).hostname}.`, false); } }),

    tool({ name: "project.list", description: "List known development projects with their GitHub repository and scripts.", schema: none, readOnly: true, untrusted: true, risk: 1, title: () => "List projects", run: async () => { const l = await projects(); return ok(l.length ? `I know ${l.length} project${l.length > 1 ? "s" : ""}: ${l.slice(0, 5).map((p) => p.name).join(", ")}.` : "I haven't found any projects. Add a project folder in settings.", true, l.map((p) => ({ name: p.name, repository: p.remote, scripts: Object.keys(p.scripts) }))); } }),
    tool({ name: "project.open", description: "Open a development project in Visual Studio Code, or its folder when the editor is not installed.", schema: z.object({ name: nm.optional() }), risk: 2, title: (a) => `Open project${a.name ? ` ${a.name}` : ""}`, preview: async (a) => { const p = await pin(a, () => project(a.name)); return `${p.name} at ${p.path}`; },
      run: async (a) => { const p = await pin(a, () => project(a.name)); if (best("visual studio code", await h.apps(), (x) => x.name, 0.9)) { const o = await launch("visual studio code", [p.path]); return { ...o, say: o.verified ? `${p.name} is open in Visual Studio Code.` : o.say }; } const e = await d.openPath(p.path); return e ? fail(e) : ok(`Visual Studio Code isn't installed, so I opened the ${p.name} folder.`, false); } }),
    tool({ name: "project.status", description: "Read a project's git branch and uncommitted changes.", schema: z.object({ name: nm.optional() }), readOnly: true, untrusted: true, risk: 1, title: (a) => `Git status${a.name ? ` of ${a.name}` : ""}`, run: async (a) => { const p = await project(a.name); const o = await new Promise<string>((res, rej) => execFile("git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=", "-C", p.path, "status", "--porcelain", "-b"], { timeout: 10000, windowsHide: true }, (e, so) => (e ? rej(new Error("git couldn't read that project")) : res(so)))); const ls = o.trim().split("\n"); return ok(`${p.name} is on ${ls[0].slice(3).split("...")[0]} with ${ls.length - 1 || "no"} uncommitted change${ls.length === 2 ? "" : "s"}.`, true, ls.slice(0, 40)); } }),
    tool({ name: "project.run", description: "Run one of a project's own package.json scripts, such as test or build. The user approves the exact command.", schema: z.object({ project: nm, workflow: z.string().trim().regex(/^(?:the )?[\w:. -]{1,60}$/) }), risk: 2, title: (a) => `Run ${a.workflow} in ${a.project}`,
      preview: async (a) => { const { p, s } = await pin(a, () => script(a)); return `npm run ${s} in ${p.name}: ${p.scripts[s].slice(0, 160)}`; },
      run: async (a) => {
        const { p, s } = await pin(a, () => script(a)); cache = null; const now = (await projects()).find((x) => x.path === p.path);
        if (now?.scripts[s] !== p.scripts[s]) return fail(`That script changed after I asked, so I didn't run it.`);
        // The script name was matched against package.json and has no shell characters. No other text reaches the shell.
        if (!/^[\w:.-]+$/.test(s)) return fail("That script's name isn't safe to run.");
        const c = process.platform === "win32" ? spawn("cmd.exe", ["/d", "/s", "/c", `npm run ${s}`], { cwd: p.path, windowsHide: true }) : spawn("npm", ["run", s], { cwd: p.path, detached: true });
        let out = ""; const add = (b: Buffer) => { out = (out + b).slice(-8000); }; c.stdout.on("data", add); c.stderr.on("data", add);
        const code = await Promise.race([new Promise<number | string>((r) => { c.on("exit", (x) => r(x ?? 1)); c.on("error", (e) => r(e.message)); }), sleep(25000).then(() => null)]);
        if (code === null) { running.set(`${p.name}:${s}`, c); return ok(`${s} is still running in ${p.name}. I'll leave it going.`, true, { pid: c.pid, output: out.slice(-1500) }); }
        return code === 0 ? ok(`${s} finished without errors in ${p.name}.`, true, { output: out.slice(-1500) }) : fail(`${s} failed in ${p.name}, ${typeof code === "number" ? `with exit code ${code}` : code}.`, { output: out.slice(-1500) });
      } }),
    tool({ name: "github.open", description: "Open a GitHub repository in the browser: one the user has as a project, or under their GitHub account.", schema: z.object({ repo: nm }), risk: 1, title: (a) => `Open the ${a.repo} repository`,
      run: async (a) => { const r = await repo(a.repo), url = `https://github.com/${r.full}`; await d.openUrl(url); return ok(`Opening ${r.name} on GitHub.`, false, { url }); } }),
    tool({ name: "github.read", description: "Read a repository on GitHub: open issues, open pull requests, latest builds (Actions runs) or latest commits.", schema: z.object({ repo: nm.optional(), what: z.enum(["issues", "pulls", "builds", "commits"]) }), readOnly: true, untrusted: true, risk: 1, title: (a) => `Read ${a.what === "pulls" ? "pull requests" : a.what}${a.repo ? ` of ${a.repo}` : ""}`,
      run: async (a) => {
        const r = await repo(a.repo), few = (n: number, w: string) => (n >= 50 ? `at least 50 ${w}s` : `${n || "no"} ${w}${n === 1 ? "" : "s"}`);
        if (a.what === "issues") { const l = await d.github.issues(r.full); return ok(`${r.name} has ${few(l.length, "open issue")}${l[0] ? `. The newest is ${l[0].title}` : ""}.`, true, l); }
        if (a.what === "pulls") { const l = await d.github.pulls(r.full); return ok(`${r.name} has ${few(l.length, "open pull request")}${l[0] ? `. The newest is ${l[0].title}` : ""}.`, true, l); }
        if (a.what === "commits") { const l = await d.github.commits(r.full); return ok(l[0] ? `The latest change to ${r.name} is: ${l[0].title}.` : `${r.name} has no commits.`, true, l); }
        const l = await d.github.builds(r.full), x = l[0]; return ok(!x ? `${r.name} has no builds.` : `The latest build of ${r.name}, ${x.name}, ${x.status === "success" ? "passed" : x.status === "failure" ? "failed" : x.status === "running" ? "is still running" : `ended as ${x.status.replace(/_/g, " ")}`}.`, true, l);
      } }),
    tool({ name: "github.create_issue", description: "Create an issue in a GitHub repository. Needs the user's GitHub key.", schema: z.object({ repo: nm, title: z.string().trim().min(3).max(200) }), risk: 2, title: (a) => `Create an issue in ${a.repo}`,
      preview: async (a) => { if (!d.github.signedIn) throw new Error("I need your GitHub access key for that. Add it in settings"); return `“${a.title}” in ${(await pin(a, () => repo(a.repo))).full}, where others may see it`; },
      run: async (a) => { const r = await pin(a, () => repo(a.repo)), i = await d.github.createIssue(r.full, a.title); return i ? ok(`Issue ${i.number} is created in ${r.name}.`, true, i) : fail("GitHub took the request, but the issue doesn't read back as I wrote it."); } }),

    tool({ name: "device.list", description: "List connected home devices and their state, from the user's Home Assistant.", schema: none, readOnly: true, untrusted: true, risk: 1, title: () => "List connected devices", run: async () => { const l = await d.devices.list(), on = l.filter((x) => SWITCHED.includes(x.kind) && isOn(x)); return ok(l.length ? `I can reach ${l.length} device${l.length === 1 ? "" : "s"}. ${on.length ? `On now: ${on.slice(0, 5).map((x) => x.name).join(", ")}${on.length > 5 ? " and others" : ""}.` : "None is on."}` : "Home Assistant has no devices I can use.", true, l); } }),
    tool({ name: "device.read", description: "Read one connected device or sensor.", schema: z.object({ name: nm }), readOnly: true, untrusted: true, risk: 1, title: (a) => `Read ${a.name}`, run: async (a) => { const x = await d.devices.find(a.name, ALL); return ok(x.state === "unavailable" ? `${x.name} isn't answering.` : `${x.name}: ${x.state}${x.level !== null && isOn(x) ? `, ${x.level} percent` : ""}.`, true, x); } }),
    tool({ name: "device.set", description: "Turn a connected light, plug, fan, media player or blind on or off (open or closed), or set its level in percent.", schema: z.object({ name: nm, on: z.boolean().optional(), level: pct.optional() }).refine((a) => a.on !== undefined || a.level !== undefined), risk: (a) => care(a.name, SWITCHED), title: (a) => (a.level !== undefined ? `Set ${a.name} to ${a.level}%` : `Turn ${a.name} ${a.on ? "on" : "off"}`), preview: async (a) => { const x = await device(a, SWITCHED); return `${x.name}, now ${x.state}`; }, run: setDevice }),
    tool({ name: "device.start", description: "Activate a scene, press a device's button (such as a 3D printer's) or start a script in Home Assistant.", schema: z.object({ name: nm }), risk: 2, title: (a) => `Start ${a.name}`, preview: async (a) => { const x = await device(a, STARTED); return `${x.name} (${x.kind})`; },
      run: async (a) => { const x = await device(a, STARTED); if (x.state === "unavailable") return fail(`${x.name} isn't answering.`); await d.devices.call(x.kind, x.kind === "button" ? "press" : "turn_on", x.id); if (x.kind === "script") return ok(`${x.name} is started.`, false);
        // Home Assistant notes the time a scene or button was last used.
        return (await until(async () => { const y = await d.devices.state(x.id); return y && y.state !== x.state; }, 4000, 400)) ? ok(`${x.name} is done.`, true) : fail(`I asked, but Home Assistant didn't register ${x.name}.`); } }),
    tool({ name: "device.temperature", description: "Set a thermostat's target temperature, in the unit Home Assistant uses.", schema: z.object({ name: nm, degrees: z.number().min(5).max(90) }), risk: 2, title: (a) => `Set ${a.name} to ${a.degrees} degrees`, preview: async (a) => (await device(a, ["climate"])).name, run: async (a) => { const x = await device(a, ["climate"]); await d.devices.call("climate", "set_temperature", x.id, { temperature: a.degrees }); return ok(`I've asked ${x.name} for ${a.degrees} degrees.`, false); } }),

    tool({ name: "settings.open", description: "Open a page of Windows settings. The user makes the change there.", schema: z.object({ page: z.enum(Object.keys(WINDOWS_PAGES) as [WindowsPage, ...WindowsPage[]]) }), risk: 1, title: (a) => `Open ${WINDOWS_PAGES[a.page][1]}`,
      run: async (a) => { const [u, n] = WINDOWS_PAGES[a.page]; await d.openSettings(u); const w = await until(async () => (await windows()).find((x) => x.active && /settings/i.test(`${x.app} ${x.title}`)), 8000); return w ? ok(`Here ${/s$/.test(n) ? "are" : "is"} the ${n}.`.replace("the Windows", "Windows"), true) : ok(`I asked Windows for the ${n}, but I can't see the page yet.`, false); } }),
    tool({ name: "app.update", description: "Check whether a newer version of this assistant has been published, and open its download page if so.", schema: none, risk: 1, title: () => "Check for a new version of JARVIS", run: async () => { const u = await d.update(); if (!u) return fail("I couldn't find any published version."); if (!u.newer) return ok("You have the newest version.", true, u); await d.openUrl(u.url); return ok(`Version ${u.version} is out. I've opened its download page.`, false, u); } }),
    tool({ name: "workspace.open", description: "Open a named workspace: a saved set of applications and projects.", schema: z.object({ name: nm }), risk: 1, title: (a) => `Open the ${a.name} workspace`,
      run: async (a) => { const w = best(a.name, d.settings().workspaces, (x) => x.name); if (!w) return fail(d.settings().workspaces.length ? `I don't have a workspace called ${a.name}.` : "You haven't set up any workspaces yet. Add one in settings."); const r: { name: string; ok: boolean; verified: boolean }[] = []; for (const n of w.item.apps) { const o = await launch(n).catch(() => fail("")); r.push({ name: n, ok: o.ok, verified: o.verified }); }
        for (const n of w.item.projects) { const p = await project(n).catch(() => null); const o = p ? await launch("visual studio code", [p.path]) : fail(""); r.push({ name: n, ok: o.ok, verified: o.verified }); }
        const bad = r.filter((x) => !x.ok); return bad.length ? fail(`${w.item.name} is partly open. I couldn't open ${bad.map((x) => x.name).join(" or ")}.`, r) : ok(`Your ${w.item.name} workspace is open.`, r.every((x) => x.verified), r); } }),
  ];
  const script = async (a: { project: string; workflow: string }) => { const p = await project(a.project); const m = best(a.workflow.replace(/^the /, ""), Object.keys(p.scripts), (s) => s.replace(/[:_-]/g, " ")); if (!m) throw new Error(`${p.name} has no script called ${a.workflow}`); return { p, s: m.item }; };
  return { tools, projects, dispose: () => { for (const c of running.values()) { try { if (process.platform === "win32") spawn("taskkill", ["/pid", String(c.pid), "/t", "/f"], { windowsHide: true }); else process.kill(-c.pid!); } catch { /* already gone */ } } } };
}
