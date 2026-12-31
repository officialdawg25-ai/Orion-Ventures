import { app, BrowserWindow, dialog, ipcMain, Menu, powerMonitor, protocol, safeStorage, screen, session, shell, Tray, nativeImage, utilityProcess, type UtilityProcess } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { best } from "../core/match";
import { ActionEngine } from "../core/engine";
import type { Host } from "../core/host";
import type { UiCommand } from "../core/intents";
import type { Boot, KeyName, Overlay, Pointer, Push, SelfTest, SensorState, SpeechState } from "../core/ipc";
import { listenMs, loadSettings, Settings } from "../core/settings";
import { fetchNet } from "../core/desk/net";
import { Budget } from "../core/budget";
import { createDesk } from "./desk";
import type { SpeechOut } from "../speech/worker";
import { Ai } from "./ai";
import { Assistant } from "./assistant";
import { Audit } from "./audit";
import { Devices, homeUrl } from "./devices";
import { Files } from "./files";
import { GitHub, latest, newer } from "./github";
import { Telemetry } from "./telemetry";
import { buildTools } from "./tools";
import { LinuxHost } from "./platform/linux";
import { WindowsHost } from "./platform/windows";

const TEST = !app.isPackaged && process.env.JARVIS_TEST === "1";
if (process.env.JARVIS_DATA && !app.isPackaged) app.setPath("userData", process.env.JARVIS_DATA);
// Hidden windows must keep tracking hands and listening, or desktop control would stop when the interface closes.
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
// Hand tracking needs a WebGL context even when it runs on the processor. Only this app's own pages ever use it.
app.commandLine.appendSwitch("enable-unsafe-swiftshader");
// The interface has no business on the network, and neither has Chromium's own background traffic. The AI and GitHub calls go through Node, not through this.
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");
protocol.registerSchemesAsPrivileged([{ scheme: "jarvis", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

const root = path.join(__dirname, "..");
const res = (...p: string[]) => (app.isPackaged ? path.join(process.resourcesPath, ...p) : path.join(root, "..", "resources", ...p));
const data = (...p: string[]) => path.join(app.getPath("userData"), ...p);

let settings: Settings; let win: BrowserWindow, overlay: BrowserWindow, tray: Tray | null = null;
let host: Host, engine: ActionEngine, ai: Ai, budget: Budget, assistant: Assistant, audit: Audit, telemetry: Telemetry, built: ReturnType<typeof buildTools>, desk: ReturnType<typeof createDesk>;
let speech: UtilityProcess | null = null; let speechCrashes = 0;
const sp: SpeechState = { ready: false, error: null, listening: false, vad: false, loadMs: null };
let sensors: SensorState = { camera: false, mic: false }, desktop = false, locked = false, quitting = false, visible = false;
const uiWait = new Map<number, (s: string | null) => void>(); let uiSeq = 0;

const push = (p: Push) => { if (win && !win.isDestroyed()) win.webContents.send("push", p); };

// ---- settings and the AI key ----------------------------------------------------------------------------
const settingsFile = () => data("settings.json"), keyFile = () => data("ai-key.bin");
function readSettings() { try { settings = loadSettings(JSON.parse(fs.readFileSync(settingsFile(), "utf8"))); } catch { settings = loadSettings({}); } }
function writeSettings() { const t = `${settingsFile()}.tmp`; fs.writeFileSync(t, JSON.stringify(settings, null, 2), { mode: 0o600 }); fs.renameSync(t, settingsFile()); }
function loadKey(): string | null {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  try { return safeStorage.decryptString(fs.readFileSync(keyFile())); } catch { return null; }
}

/** Keys for other services. As with the AI key, they are encrypted for this Windows account and never reach the interface. */
const keyShape: Record<KeyName, RegExp> = { github: /^(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})$/, home: /^[\w-]+\.[\w-]+\.[\w-]+$/ };
const secrets: Partial<Record<KeyName, string>> = {}, secretFile = (n: KeyName) => data(`${n}-key.bin`);
function loadSecrets() { for (const n of ["github", "home"] as const) try { secrets[n] = safeStorage.decryptString(fs.readFileSync(secretFile(n))); } catch { delete secrets[n]; } }
const GITHUB = (!app.isPackaged && process.env.JARVIS_GITHUB) || undefined;
const devices = new Devices(() => ({ url: settings.homeUrl, token: secrets.home ?? null }));
/** Reads for the presentations. In development a test server can stand in for the internet. */
const WORLD = (!app.isPackaged && process.env.JARVIS_WORLD) || "";
const net = fetchNet({ extra: (u): Record<string, string> => ({ "user-agent": "Orion-JARVIS", ...(u.startsWith("https://api.github.com/") && secrets.github ? { authorization: `Bearer ${secrets.github}` } : {}) }), ...(WORLD ? { fetch: ((u: string, i?: RequestInit) => fetch(`${WORLD}/?u=${encodeURIComponent(u)}`, i)) as typeof fetch } : {}) });
const kept = (n: string) => ({ load: () => { try { return fs.readFileSync(data(n), "utf8"); } catch { return null; } }, save: (s: string) => { const t = data(`${n}.tmp`); fs.writeFileSync(t, s, { mode: 0o600 }); fs.renameSync(t, data(n)); } });
/** The Orion sign-in, encrypted like the keys. Where the computer can't encrypt, it lasts until JARVIS closes. */
let signedIn: string | null = null; const vault = { load: () => { if (signedIn) return signedIn; try { return safeStorage.decryptString(fs.readFileSync(data("orion.bin"))); } catch { return null; } }, save: (v: string | null) => { signedIn = v; if (v === null) fs.rmSync(data("orion.bin"), { force: true }); else if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(data("orion.bin"), safeStorage.encryptString(v), { mode: 0o600 }); } };
async function saveReport(name: string, html: string) {
  const dir = path.join(reports, "Orion JARVIS"), base = path.basename(name); fs.mkdirSync(dir, { recursive: true }); let f = path.join(dir, base); for (let n = 2; fs.existsSync(f); n++) f = path.join(dir, base.replace(/(\.\w+)$/, ` ${n}$1`));
  await fs.promises.writeFile(f, html, { flag: "wx" }); return { ok: true, where: "your Documents, in the folder Orion JARVIS", verified: (await fs.promises.readFile(f, "utf8")) === html };
}
let reports = "";
async function checkUpdate() { const v = await latest(GITHUB); return v && { ...v, newer: newer(v.version, app.getVersion()) }; }

// ---- windows -------------------------------------------------------------------------------------------------
const webPreferences = () => ({ preload: path.join(root, "preload", "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, backgroundThrottling: false, spellcheck: false });
function show(how?: string) { visible = true; setDesktop(false); if (win.isMinimized()) win.restore(); win.setFullScreen(!TEST); win.show(); win.focus(); syncOverlay(); push({ ch: "activate", v: how ?? "app" }); }
function hide() { visible = false; if (assistant && desk?.presenter.active) assistant.interrupt(); if (win.isFullScreen()) win.setFullScreen(false); win.hide(); push({ ch: "hidden", v: { desktop } }); syncOverlay(); }
function setDesktop(on: boolean): boolean {
  if (on === desktop) return desktop;
  if (!on) host.button(false);
  desktop = on && !locked && sensors.camera; push({ ch: "desktop", v: desktop }); if (desktop) hide(); updateTray(); syncOverlay(); return desktop;
}
/** The overlay is the always-visible sensor indicator, and the cursor and approval card while the interface is hidden. */
function syncOverlay() { if (!overlay || overlay.isDestroyed()) return; if (!visible && (sensors.camera || sensors.mic || desktop || engine?.pending())) { overlay.setBounds(screen.getPrimaryDisplay().bounds); overlay.showInactive(); overlay.setAlwaysOnTop(true, "screen-saver"); } else overlay.hide(); }

function createWindows() {
  const b = screen.getPrimaryDisplay().bounds;
  win = new BrowserWindow({ ...b, ...(TEST ? { width: 1600, height: 900 } : {}), show: false, frame: false, backgroundColor: "#030506", title: "Orion JARVIS", icon: path.join(root, "renderer", "icon.png"), webPreferences: webPreferences() });
  overlay = new BrowserWindow({ ...b, show: false, frame: false, transparent: true, focusable: false, skipTaskbar: true, hasShadow: false, resizable: false, alwaysOnTop: true, title: "Orion JARVIS overlay", webPreferences: webPreferences() });
  overlay.setIgnoreMouseEvents(true); overlay.setContentProtection(false);
  void win.loadURL(`jarvis://app/index.html${TEST ? "#test" : ""}`); void overlay.loadURL("jarvis://app/overlay.html");
  win.on("close", (e) => { if (!quitting) { e.preventDefault(); hide(); } });
  win.webContents.on("render-process-gone", () => { sensors = { camera: false, mic: false }; host.button(false); if (!quitting) win.reload(); });
}
function lockDown() {
  session.defaultSession.setSpellCheckerEnabled(false); // otherwise Chromium downloads dictionaries
  const s = session.defaultSession, ours = (u: string) => u.startsWith("jarvis://app/");
  s.setPermissionRequestHandler((wc, p, cb, d) => cb(p === "media" && wc === win?.webContents && ours(d.requestingUrl)));
  s.setPermissionCheckHandler((_wc, p, origin) => p === "media" && origin.startsWith("jarvis://app"));
  // The interface has no reason to reach the network, so it can't.
  s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(jarvis:|blob:|data:|devtools:)/.test(d.url) }));
  app.on("web-contents-created", (_e, wc) => { wc.setWindowOpenHandler(() => ({ action: "deny" })); wc.on("will-navigate", (e, u) => { if (!ours(u)) e.preventDefault(); }); wc.on("will-attach-webview", (e) => e.preventDefault()); });
}
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' data: blob:; media-src 'self' blob: mediastream:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MIME: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css", wasm: "application/wasm", png: "image/png", svg: "image/svg+xml", woff2: "font/woff2", task: "application/octet-stream", json: "application/json" };
function serve() {
  protocol.handle("jarvis", async (req) => {
    const u = new URL(req.url); if (u.host !== "app") return new Response("", { status: 404 });
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, "") || "index.html";
    const base = rel.startsWith("vision/") ? res("vision") : path.join(root, "renderer");
    const f = path.resolve(base, rel.startsWith("vision/") ? rel.slice(7) : rel);
    const body = f.startsWith(base + path.sep) ? await fs.promises.readFile(f).catch(() => null) : null;
    if (!body) return new Response("", { status: 404 });
    return new Response(new Uint8Array(body), { headers: { "content-type": MIME[path.extname(f).slice(1)] ?? "application/octet-stream", "content-security-policy": CSP, "x-content-type-options": "nosniff" } });
  });
}

// ---- speech ----------------------------------------------------------------------------------------------------
const speechState = (p: Partial<SpeechState>) => { Object.assign(sp, p); push({ ch: "speech", v: { ...sp } }); };
function startSpeech() {
  const models = res("models");
  if (!fs.existsSync(path.join(models, "silero_vad.onnx"))) { speechState({ error: "Speech models are not installed. Run “npm run models”.", ready: false }); return; }
  speech = utilityProcess.fork(path.join(root, "speech", "worker.cjs"), [], { serviceName: "Orion JARVIS speech", stdio: TEST ? "inherit" : "ignore" });
  speech.postMessage({ t: "init", models, tmp: data("tmp"), wake: settings.voice.wakeSensitivity, check: path.join(root, "speech", "check.wav"), clap: settings.clap });
  speech.on("message", (m: SpeechOut) => {
    if (m.t === "ready") speechState({ ready: true, error: null, loadMs: m.ms });
    else if (m.t === "error") speechState({ error: m.message });
    else if (m.t === "vad") speechState({ vad: m.active });
    else if (m.t === "listening") speechState({ listening: m.on });
    else if (locked) return;
    else if (m.t === "wake") assistant.wake();
    else if (m.t === "clap") { if (!settings.clap.enabled) return; if (visible) push({ ch: "clap", v: null }); else { show("clap"); speech?.postMessage({ t: "listen", ms: 9000 }); } }
    else if (m.t === "text") void assistant.hear(m.text);
  });
  speech.on("exit", () => { speech = null; speechState({ ready: false, listening: false, vad: false }); if (!quitting && ++speechCrashes < 4) setTimeout(startSpeech, 1500); else if (!quitting) speechState({ error: "Speech recognition keeps stopping. Restart the app." }); });
}

// ---- assistant ----------------------------------------------------------------------------------------------------
const ui = (command: UiCommand) => new Promise<string | null>((r) => {
  if (command.type === "hide") { r(null); hide(); return; }
  if (command.type === "desktop_pointer") { r(!sensors.camera && command.on ? "The camera is off, so I can't see your hands. Say turn on the camera." : setDesktop(command.on) ? "Desktop control is on. Raise an open palm to begin." : "Desktop control is off."); return; }
  if (!visible && command.type !== "camera" && command.type !== "mic") show();
  const id = ++uiSeq; const t = setTimeout(() => { uiWait.delete(id); r("The interface didn't respond."); }, 15000);
  uiWait.set(id, (s) => { clearTimeout(t); uiWait.delete(id); r(s); }); push({ ch: "ui", v: { id, command } });
});

function init() {
  host = process.platform === "win32" ? new WindowsHost(app.isPackaged ? res("native", "JarvisHost.exe") : path.join(root, "native", "JarvisHost.exe")) : new LinuxHost();
  telemetry = new Telemetry(host);
  telemetry.self = () => { const m = app.getAppMetrics(); return { memMB: Math.round(m.reduce((a, x) => a + x.memory.workingSetSize, 0) / 1024), cpuPct: Math.round((m.reduce((a, x) => a + x.cpu.percentCPUUsage, 0) / Math.max(1, process.platform === "win32" ? 1 : os.cpus().length)) * 10) / 10 }; };
  audit = new Audit(data("audit", "audit.jsonl"));
  const home = app.getPath("home");
  // A system without a set Documents folder reports the home folder, which would open far too much.
  const dir = (n: Parameters<typeof app.getPath>[0]) => { const own = path.join(home, n[0].toUpperCase() + n.slice(1)); try { const p = app.getPath(n); return path.resolve(p) === path.resolve(home) ? own : p; } catch { return own; } };
  const guesses = ["Projects", "projects", "dev", "code", "source/repos", "repos", "Documents/GitHub", "GitHub"].map((x) => path.join(home, x));
  const projectRoots = () => [...new Set([...settings.projectRoots, ...guesses])].filter((p) => fs.existsSync(p));
  const files = new Files({ documents: dir("documents"), desktop: dir("desktop"), downloads: dir("downloads"), pictures: dir("pictures"), music: dir("music"), videos: dir("videos"), home }, () => [...projectRoots(), ...settings.projects.map((p) => p.path)]);
  built = buildTools({ host, files, telemetry, settings: () => settings, openPath: (p) => shell.openPath(p), openUrl: async (u) => { if (!u.startsWith("https://")) throw new Error("only https addresses can be opened"); await shell.openExternal(u); }, trash: (p) => shell.trashItem(p), screenshotDir: path.join(dir("pictures"), "Orion JARVIS"),
    devices, github: new GitHub(() => secrets.github ?? null, GITHUB), update: checkUpdate, openSettings: async (u) => { if (process.platform !== "win32") throw new Error("Windows settings only exist on Windows"); if (!/^ms-settings:[a-z-]*$/.test(u)) throw new Error("that isn't a settings page"); await shell.openExternal(u); },
    projectRoots, ownPid: process.pid });
  reports = dir("documents");
  desk = createDesk({ net, readings: kept("readings.json"), memory: kept("desk.json"), vault, save: saveReport, settings: () => settings, assistant: () => assistant, emit: (v) => push({ ch: "desk", v }), reading: (v) => push({ ch: "read", v }), ui });
  engine = new ActionEngine([...built.tools, ...desk.tools], { audit: (e) => audit.write(e), onChange: (e) => { push({ ch: "exec", v: e }); assistant?.onExecution(e); syncOverlay(); } });
  loadSecrets(); if (devices.ready) void devices.list().catch(() => {}); // so that the first command knows what is a lamp
  budget = new Budget(kept("budget.json"), () => settings.ai.dailyTokens); ai = new Ai(engine, () => settings.ai, "computer", { budget, tell: (v) => push({ ch: "read", v }) }); const k = loadKey(); if (k) ai.setKey(k, process.env.ANTHROPIC_BASE_URL);
  assistant = new Assistant({
    engine, ai, knowsApp: async (n) => !!best(n, await host.apps(), (a) => a.name, 0.72), aiEnabled: () => settings.ai.enabled, honorific: () => settings.voice.honorific, say: (text, id) => push({ ch: "say", v: { id, text } }), hush: () => push({ ch: "hush", v: null }), ui, activate: (how) => { if (!visible && !desktop) show(how); },
    onPhase: (v) => push({ ch: "phase", v }), onTurn: (v) => push({ ch: "turn", v }), listenFor: (ms) => speech?.postMessage({ t: "listen", ms }), followUpMs: () => listenMs(settings.voice), open: () => settings.voice.mode === "open", rest: () => speech?.postMessage({ t: "reset" }), desk: desk.presenter, ownWorkspace: (n) => !!best(n, settings.workspaces, (w) => w.name, 0.72), voiceActive: () => sp.vad,
  });
  void desk.orion.start();
}

async function selfTest(): Promise<SelfTest[]> {
  const t = async (name: string, f: () => Promise<string>): Promise<SelfTest> => { try { return { name, ok: true, detail: await f() }; } catch (e) { return { name, ok: false, detail: e instanceof Error ? e.message : String(e) }; } };
  return Promise.all([
    t("Desktop control", async () => { const w = await host.windows(); return `${host.platform === "windows" ? "Windows" : "Linux (development)"}, ${w.length} windows visible`; }),
    t("Audio output", async () => { const v = await host.getVolume(); if (!v.available) throw new Error("No output device"); return `Volume ${v.level}%${v.muted ? ", muted" : ""}`; }),
    t("System sensors", async () => { const s = await telemetry.read(); return `CPU ${s.cpuPct ?? "?"}%, memory ${Math.round(s.memPct)}%`; }),
    t("Speech recognition", async () => { for (let i = 0; i < 130 && !sp.ready && !sp.error; i++) await new Promise((r) => setTimeout(r, 150)); if (!sp.ready) throw new Error(sp.error ?? "Still loading"); return `On this computer, loaded in ${((sp.loadMs ?? 0) / 1000).toFixed(1)} s`; }),
    t("Audit log", async () => { const v = audit.verify(); if (!v.ok) throw new Error(`Altered at entry ${v.brokenAt}`); return `${v.entries} entries, intact`; }),
    t("AI conversation", async () => { if (!ai.ready) throw new Error("Not connected (optional)"); return settings.ai.model; }),
  ]);
}

const str = (v: unknown, n = 2000) => { if (typeof v !== "string" || v.length > n) throw new Error("bad argument"); return v; };
const calls: Record<string, (...a: any[]) => unknown> = {
  boot: async (): Promise<Boot> => ({ platform: host.platform, version: app.getVersion(), settings, checks: await selfTest(), aiReady: ai.ready, canStoreKey: safeStorage.isEncryptionAvailable(), firstRun: !settings.onboarded, aiUsed: budget.spent, keys: { github: !!secrets.github, home: !!secrets.home } }),
  saveSettings: (p: unknown) => {
    const next = Settings.parse({ ...settings, ...(p as object) }); if (next.homeUrl && !homeUrl(next.homeUrl)) next.homeUrl = settings.homeUrl; const old = settings; settings = next; writeSettings();
    if (old.voice.wakeSensitivity !== next.voice.wakeSensitivity) speech?.postMessage({ t: "init", models: res("models"), tmp: data("tmp"), wake: next.voice.wakeSensitivity, clap: next.clap });
    speech?.postMessage({ t: "clap", cfg: next.clap });
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: next.desktop.openAtLogin, args: ["--background"] });
    push({ ch: "settings", v: next }); return next;
  },
  setAiKey: (k: unknown) => {
    if (k === null) { fs.rmSync(keyFile(), { force: true }); ai.setKey(null); return { ok: true, message: "Key removed." }; }
    const key = str(k, 300).trim(); if (!/^sk-ant-[\w-]{20,}$/.test(key)) return { ok: false, message: "That doesn't look like a Claude API key. It starts with sk-ant-." };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, message: "This computer can't encrypt the key, so it was not saved." };
    fs.writeFileSync(keyFile(), safeStorage.encryptString(key), { mode: 0o600 }); ai.setKey(key, process.env.ANTHROPIC_BASE_URL); return { ok: true, message: "Key saved, encrypted for your Windows account." };
  },
  setKey: (n: unknown, k: unknown) => {
    if (n !== "github" && n !== "home") throw new Error("bad argument"); const name = n === "github" ? "GitHub" : "Home Assistant";
    if (n === "github") desk.reader.forget();
    if (k === null) { fs.rmSync(secretFile(n), { force: true }); delete secrets[n]; return { ok: true, message: "Key removed." }; }
    const key = str(k, 1000).trim(); if (!keyShape[n].test(key)) return { ok: false, message: `That doesn't look like a ${name} access key.` };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, message: "This computer can't encrypt the key, so it was not saved." };
    fs.writeFileSync(secretFile(n), safeStorage.encryptString(key), { mode: 0o600 }); secrets[n] = key; return { ok: true, message: "Key saved, encrypted for your Windows account." };
  },
  arrived: () => { if (sensors.camera && settings.camera.presence && settings.camera.welcome && !locked) assistant.arrived(); },
  run: (t: unknown, a: unknown, s: unknown) => assistant.run(str(t, 60), a, s === "gesture" ? "gesture" : "ui"),
  hear: (t: unknown) => assistant.hear(str(t), "ui"),
  approve: (v: unknown) => assistant.approve(v === "hold" ? "hold" : v === "pinch" ? "pinch" : "click"),
  reject: () => assistant.reject(), interrupt: () => assistant.interrupt(),
  desk: (r: unknown) => desk.request(r), signIn: (e: unknown, p: unknown) => desk.orion.signIn(str(e, 200), str(p, 500)), signOut: () => desk.orion.signOut(),
  audit: () => ({ entries: audit.recent(120), verify: audit.verify() }),
  hide: () => hide(), desktopPointer: (on: unknown) => setDesktop(on === true),
  pickFolder: async () => (await dialog.showOpenDialog(win, { properties: ["openDirectory"] })).filePaths[0] ?? null,
  appIcons: async () => (await host.apps()).slice(0, 400),
};
const num = (v: unknown) => { const n = Number(v); if (!Number.isFinite(n)) throw new Error("bad number"); return n; };
const sends: Record<string, (...a: any[]) => void> = {
  audio: (s: unknown) => { if (s instanceof Float32Array && s.length <= 16000 && !locked) speech?.postMessage({ t: "audio", s }); },
  speaking: (on: unknown) => speech?.postMessage({ t: "speaking", on: on === true, barge: settings.voice.mode === "open" && !engine.pending() }), spoke: (id: unknown) => assistant.spoke(num(id)),
  uiDone: (id: unknown, say: unknown) => uiWait.get(num(id))?.(say === null ? null : str(say)),
  sensors: (s: SensorState) => { sensors = { camera: s?.camera === true, mic: s?.mic === true }; if (!sensors.mic) speech?.postMessage({ t: "reset" }); if (!sensors.camera) setDesktop(false); updateTray(); syncOverlay(); },
  overlay: (o: Overlay) => { if (overlay.isVisible()) overlay.webContents.send("push", { ch: "overlay", v: { ...o, desktop } } satisfies Push); },
  pointer: (p: Pointer) => {
    // Gestures reach the real desktop only while the user has switched desktop control on, and never during an approval.
    if (!desktop || locked) return; if (engine.pending()) { host.button(false); return; }
    if (p.k === "move") host.pointer(num(p.x), num(p.y)); else if (p.k === "down") host.button(true); else if (p.k === "up") host.button(false); else if (p.k === "wheel") host.wheel(num(p.dx), num(p.dy));
  },
};
const trusted = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => e.sender === win?.webContents && !!e.senderFrame?.url.startsWith("jarvis://app/index.html");
ipcMain.handle("call", (e, name: string, a: unknown[]) => { if (!trusted(e) || !Object.hasOwn(calls, name)) throw new Error("not allowed"); return calls[name](...a); });
ipcMain.on("send", (e, name: string, a: unknown[]) => { if (!trusted(e) || !Object.hasOwn(sends, name)) return; try { sends[name](...a); } catch { /* malformed message from the interface */ } });

function updateTray() {
  if (!tray) return; tray.setToolTip(`Orion JARVIS. Camera ${sensors.camera ? "on" : "off"}, microphone ${sensors.mic ? "on" : "off"}`);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: "Open", click: () => show("tray") }, { label: `Turn off camera and microphone`, enabled: sensors.camera || sensors.mic, click: () => push({ ch: "sensors_off", v: "tray" }) }, { label: "Stop desktop control", enabled: desktop, click: () => setDesktop(false) }, { type: "separator" }, { label: "Quit", click: () => { quitting = true; app.quit(); } }]));
}

app.on("second-instance", () => show("tray"));
app.on("window-all-closed", () => {});
app.on("before-quit", () => { quitting = true; host?.button(false); });
app.on("will-quit", () => { speech?.kill(); built?.dispose(); host?.dispose(); });
void app.whenReady().then(() => {
  const st = process.argv.find((a) => a.startsWith("--self-test="));
  if (st) { readSettings(); init(); startSpeech(); void selfTest().then((c) => { fs.writeFileSync(path.resolve(st.slice(12)), JSON.stringify({ version: app.getVersion(), checks: c }, null, 2)); quitting = true; app.quit(); }); return; }
  readSettings(); init(); serve(); lockDown(); createWindows(); startSpeech();
  try { tray = new Tray(nativeImage.createFromPath(path.join(root, "renderer", "tray.png"))); tray.on("click", () => show("tray")); updateTray(); } catch { /* no tray on this desktop */ }
  // A locked workstation neither watches, listens nor acts.
  powerMonitor.on("lock-screen", () => { locked = true; engine.pending() && assistant.reject(); setDesktop(false); push({ ch: "sensors_off", v: "lock" }); });
  powerMonitor.on("unlock-screen", () => { locked = false; push({ ch: "sensors_on", v: null }); });
  if (!process.argv.includes("--background") || !settings.onboarded) win.once("ready-to-show", () => show());
  // Asks GitHub which version is the newest. Nothing about this computer or its user is sent, and nothing installs by itself.
  const news = () => { if (settings.desktop.checkUpdates && (app.isPackaged || GITHUB)) void checkUpdate().then((u) => { if (u?.newer) push({ ch: "update", v: { version: u.version, url: u.url } }); }).catch(() => {}); }; setTimeout(news, TEST ? 3000 : 20000); setInterval(news, 24 * 3600000);
  let n = 0; setInterval(() => { if (visible || ++n % 10 === 0) void telemetry.read().then((v) => push({ ch: "stats", v })).catch(() => {}); }, 1500);
});
