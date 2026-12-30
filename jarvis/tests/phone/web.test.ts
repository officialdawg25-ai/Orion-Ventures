// The page a phone opens, in a phone-sized browser with a camera that shows pictures of real hands.
import { execFileSync } from "node:child_process"; import { mkdirSync } from "node:fs"; import type { Server } from "node:http"; import path from "node:path";
import { chromium, devices, type Browser, type BrowserContext, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hand, mix, SHAPES, type Shape } from "../hand-model"; import { handVideo } from "../fixtures/hands"; import { serve } from "./site";
const out = path.resolve(".cache/phone-e2e"), shots = path.resolve("test-results/phone"), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let b: Browser, url = "", server: Server;
beforeAll(async () => {
  mkdirSync(shots, { recursive: true }); const video = await handVideo();
  execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "-c", "vite.mobile.config.ts", "--mode", "e2e", "--logLevel", "warn"], { env: { ...process.env, JARVIS_OUT: out }, stdio: "inherit" }); ({ url, server } = await serve(out));
  b = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`, "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"] });
}, 180000);
afterAll(async () => { await b?.close(); server?.close(); });

// The browser's speech service is on the internet, so the test speaks through a stand-in with the same interface.
const speech = () => { const w = window as any; w.__recs = []; w.__say = (t: string) => { const r = w.__recs.at(-1); r.onspeechstart?.(); r.onresult?.({ results: { 0: { 0: { transcript: t }, isFinal: true }, length: 1 } }); r.stopped = true; r.onend?.(); }; w.SpeechRecognition = w.webkitSpeechRecognition = class { constructor() { w.__recs.push(this); } start() { (this as any).live = true; setTimeout(() => (this as any).onstart?.()); } abort() { (this as any).live = false; } }; };
async function open(o: { perms?: string[]; device?: string; settings?: object } = {}): Promise<{ c: BrowserContext; p: Page; errors: string[] }> {
  const c = await b.newContext({ ...devices[o.device ?? "Pixel 7"], permissions: o.perms ?? ["camera", "microphone"] }), p = await c.newPage(), errors: string[] = []; p.setDefaultTimeout(8000);
  p.on("console", (m) => m.type() === "error" && errors.push(m.text())); p.on("pageerror", (e) => errors.push(String(e))); await p.addInitScript(speech); if (o.settings) await p.addInitScript((s) => { localStorage.getItem("jarvis.settings") ?? localStorage.setItem("jarvis.settings", JSON.stringify(s)); }, o.settings);
  await p.goto(url); return { c, p, errors };
}
const ready = { onboarded: true, camera: { allowed: true }, voice: { allowed: true, honorific: "" } }, hud = (p: Page) => p.locator(".hud").waitFor({ timeout: 25000 });
const overflow = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLElement>(".hud button, .hud input, .holo button, .modal button, .modal select, .panel")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && !e.closest("nav") && (r.left < -1 || r.right > innerWidth + 1); }).map((e) => e.textContent || e.className));

it("rests when nobody uses it, and starts again when asked", async () => {
  const { c, p } = await open({ settings: { ...ready, care: { restMin: 0.15 }, gestures: { requireEngage: true } } }); await hud(p); await p.evaluate(() => { const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (x) => { const s = await g(x); s.getVideoTracks().forEach((t) => (t.enabled = false)); return s; }; }); // a camera that sees nobody
  const cam = p.locator("button.sensor", { hasText: "Camera" }); await cam.click(); await expect.poll(() => cam.innerText(), { timeout: 20000 }).toBe("Camera on"); await expect.poll(() => cam.innerText(), { timeout: 25000 }).toBe("Camera off"); await cam.click(); await expect.poll(() => cam.innerText(), { timeout: 20000 }).toBe("Camera on"); await c.close();
}, 90000);
it("lets the processor sleep when nobody touches it, and moves again at a touch", async () => {
  const { c, p } = await open({ settings: ready }); await hud(p); const drawn = () => p.evaluate(async () => { const f = WebGL2RenderingContext.prototype, o = f.clear; let n = 0; f.clear = function (m) { n++; o.call(this, m); }; await new Promise((r) => setTimeout(r, 3000)); f.clear = o; return n / 3; });
  await p.locator(".hud").click({ position: { x: 5, y: 5 } }); const busy = await drawn(); await sleep(20000); const rest = await drawn(); await p.locator(".hud").click({ position: { x: 5, y: 5 } }); await sleep(500); const again = await drawn();
  process.stderr.write(`PICTURES a second: in use ${busy.toFixed(1)}, unused ${rest.toFixed(1)}, touched ${again.toFixed(1)}\n`); expect(rest).toBeLessThan(3); expect(rest).toBeGreaterThan(0); expect(again).toBeGreaterThan(rest * 2); await c.close();
}, 90000);
describe("first visit on a phone", () => {
  it("checks itself, asks before using anything, and fits the screen", async () => {
    const { c, p, errors } = await open(); await p.getByText("Orion Ventures, version").waitFor(); await sleep(900); await p.screenshot({ path: `${shots}/1-start.png` }); await hud(p); await p.getByRole("dialog", { name: "Set up" }).waitFor(); await p.screenshot({ path: `${shots}/2-setup.png` });
    expect(await p.evaluate(() => (window as any).__t.get().camera)).toBe("off"); expect(await p.evaluate(() => (window as any).__recs.length)).toBe(0); expect(await p.getByRole("dialog").innerText()).toMatch(/browsers send the sound to their maker/);
    await p.getByRole("button", { name: "Continue without them" }).click(); await sleep(500); await p.screenshot({ path: `${shots}/3-home.png` }); expect(await overflow(p)).toEqual([]); expect(await p.locator("body").innerText()).not.toMatch(/Windows|this computer|Screenshot|Control the desktop/);
    for (const t of await p.locator(".hud .bar button, .hud .dock button").all()) expect((await t.boundingBox())!.height).toBeGreaterThanOrEqual(44); expect(errors).toEqual([]); await c.close();
  });
  it("says so when the camera is refused", async () => { const { c, p } = await open({ perms: [], settings: ready }); await p.addInitScript(() => {}); await hud(p); await p.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no", "NotAllowedError")); }); await p.getByRole("button", { name: /^Camera/ }).click(); await p.getByText("The camera is blocked. Allow it for this site").waitFor(); await c.close(); });
});
describe("in use", () => {
  it("sees real hands through the camera, on the phone itself", async () => {
    const { c, p, errors } = await open({ settings: ready }); const away: string[] = []; p.on("request", (r) => { if (!r.url().startsWith(url) && !/^(blob|data):/.test(r.url())) away.push(r.url()); }); await hud(p); await p.getByRole("button", { name: "Open holo desk" }).click();
    const seen = new Set<string>(); const end = Date.now() + 25000; while (Date.now() < end && !["fist", "point", "two", "thumb_up"].every((x) => seen.has(x))) { for (const x of await p.evaluate(() => (window as any).__t.live.pointers.map((q: any) => q.pose))) seen.add(x); await sleep(60); }
    await p.locator(".holo-dock nav button", { hasText: "Tracking" }).click(); await sleep(1200); await p.screenshot({ path: `${shots}/4-holo.png` }); console.log([...seen], await p.evaluate(() => (window as any).__t.get().vision));
    for (const x of ["fist", "point", "two", "thumb_up"]) expect(seen).toContain(x); const box = (await p.locator('[data-panel="tracking"]').boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(412); expect(await overflow(p)).toEqual([]); expect(away).toEqual([]); expect(errors.filter((e) => !/XNNPACK|INFO|W\d{4}/.test(e))).toEqual([]);
    await p.getByRole("button", { name: /^Camera/ }).click(); await sleep(300); expect(await p.evaluate(() => [(window as any).__t.get().camera, document.querySelector("video")!.srcObject])).toEqual(["off", null]); await c.close();
  }, 60000);
  it("opens a panel by hand: palm, pinch and hold, move, let go", async () => {
    const { c, p } = await open({ settings: { ...ready, camera: { allowed: false } } }); await hud(p); await p.getByRole("button", { name: "Open holo desk" }).click(); await p.locator(".holo").waitFor();
    let at = { x: 0.5, y: 0.5 }, shape: Shape = SHAPES.palm; const tick = async (n = 1) => { for (let i = 0; i < n; i++) { await p.evaluate((h) => (window as any).__t.ui.frame(h, 16 / 9, performance.now()), [hand(shape, at, { side: "Right", scale: 1.1 })]); await sleep(33); } }, pose = async (s: Shape, n: number) => { const f = shape; for (let i = 1; i <= 3; i++) { shape = mix(f, s, i / 3); await tick(); } shape = s; await tick(n); };
    await tick(40); for (let i = 0; i < 40; i++) { const e = await p.evaluate(() => { const q = (window as any).__t.live.pointers[0]; return { x: 0.5 - q.x, y: 0.42 - q.y }; }); at = { x: at.x + e.x * 0.3, y: at.y + e.y * 0.3 }; await tick(); }
    expect(await p.evaluate(() => (window as any).__t.get().engaged)).toBe(true); await p.evaluate(() => (window as any).__t.ui && document.querySelectorAll(".panel header button").forEach((x: any) => x.click())); await pose(SHAPES.pinch, 26); await p.screenshot({ path: `${shots}/5-menu.png` });
    const m = await p.evaluate(() => Object.values((window as any).__t.get().menus)[0] as any); expect(m).toBeTruthy(); const off = await p.evaluate(() => [...document.querySelectorAll(".radial span")].filter((e) => { const r = e.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth; }).length); expect(off).toBe(0);
    for (let i = 0; i < 12; i++) { at = { x: at.x, y: at.y - 0.012 }; await tick(); if ((await p.evaluate(() => (Object.values((window as any).__t.get().menus)[0] as any)?.hot)) >= 0) break; } await tick(4); await pose(SHAPES.palm, 6); expect(await p.evaluate(() => (window as any).__t.get().panels.map((x: any) => x.name))).toEqual(["system"]); await c.close();
  }, 60000);
  it("hears a request, acts, and stops listening when told", async () => {
    const { c, p } = await open({ settings: ready }); await hud(p); await p.getByRole("button", { name: "Talk" }).click(); await p.waitForFunction(() => (window as any).__recs.at(-1)?.live); await p.getByText("Listening", { exact: true }).waitFor(); await p.evaluate(() => (window as any).__say("open the holo desk")); await p.locator(".holo").waitFor();
    await p.waitForFunction(() => (window as any).__t.get().turns.some((t: any) => /holo desk is open/i.test(t.text))); await p.waitForFunction(() => { const r = (window as any).__recs.at(-1); return r.live && !r.stopped; }, null, { timeout: 15000 }); await p.evaluate(() => (window as any).__say("turn off the microphone")); await p.waitForFunction(() => (window as any).__t.get().mic === "off"); await sleep(900); expect(await p.evaluate(() => (window as any).__recs.at(-1).stopped || !(window as any).__recs.at(-1).live)).toBe(true); await c.close();
  });
  it("never pretends to control the phone", async () => {
    const { c, p } = await open({ settings: ready }); await hud(p); const ask = async (t: string) => { await p.getByLabel("Command").fill(t); await p.getByLabel("Command").press("Enter"); await sleep(400); return p.evaluate(() => (window as any).__t.get().turns.at(-1).text as string); };
    expect(await ask("turn the volume up")).toMatch(/web page isn't allowed.*Android can/); expect(await ask("turn on the flashlight")).toMatch(/web page isn't allowed/); expect(await ask("open my files")).not.toMatch(/open\.$/); expect(await ask("what happened to my phone?")).toMatch(/connected|Battery/i); expect(await ask("what is the meaning of life")).toMatch(/AI model/);
    const [pop] = await Promise.all([c.waitForEvent("page"), ask("search for weather in lagos")]); expect(pop.url() || "about:blank").toMatch(/google|blank|chrome-error/); await p.bringToFront(); await p.screenshot({ path: `${shots}/6-answers.png`, fullPage: true }); await c.close();
  });
  it("switches everything off when the page is put away", async () => { const { c, p } = await open({ settings: ready }); await hud(p); await p.getByRole("button", { name: /^Camera/ }).click(); await p.waitForFunction(() => (window as any).__t.get().camera === "on", null, { timeout: 20000 }); await p.evaluate(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }); expect(await p.evaluate(() => (window as any).__t.get().camera)).toBe("off"); await p.evaluate(() => { Object.defineProperty(document, "hidden", { value: false, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); }); await p.waitForFunction(() => (window as any).__t.get().camera === "on", null, { timeout: 20000 }); await c.close(); }, 60000);
  it.each(["iPhone SE", "Galaxy S9+", "Pixel 7 landscape", "iPad Mini"])("fits %s", async (device) => { const { c, p } = await open({ device, settings: ready }); await hud(p); await sleep(400); const n = device.replace(/\W/g, ""); await p.screenshot({ path: `${shots}/7-${n}.png` }); expect(await overflow(p)).toEqual([]); await p.getByRole("button", { name: "Settings" }).click(); await sleep(300); await p.screenshot({ path: `${shots}/8-${n}-settings.png` }); expect(await overflow(p)).toEqual([]); expect(await p.locator(".settings").innerText()).not.toMatch(/Windows, in|project folder|this computer/); await c.close(); });
});

describe("while a new version is being put online", () => {
  // Cloudflare answers with the site's front page for a file it doesn't have yet.
  const broken = async (part: RegExp, times: number) => { const c = await b.newContext({ ...devices["Pixel 7"] }), p = await c.newPage(); let n = 0; await p.route(part, (r) => (n++ < times ? r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html>" }) : r.continue())); await p.goto(url); return { c, p }; };
  it.each([["the first script", /assets\/index-[\w-]+\.js/], ["a later part", /assets\/app-core-[\w-]+\.js/]])("%s missing: says so, and recovers by itself", async (_n, part) => { const { c, p } = await broken(part, 2); await p.getByText("JARVIS is being updated").waitFor({ timeout: 8000 }); await p.locator(".hud, .modal").first().waitFor({ timeout: 25000 }); expect(await p.getByText("being updated").count()).toBe(0); expect(await p.evaluate(() => sessionStorage.getItem("jarvis.retry"))).toBeNull(); await c.close(); });
  it("stops trying in the end, and offers a button", async () => { const c = await b.newContext({ ...devices["Pixel 7"] }), p = await c.newPage(); await p.addInitScript(() => { if (!sessionStorage.getItem("t")) { sessionStorage.setItem("t", "1"); sessionStorage.setItem("jarvis.retry", "6"); } }); let off = true; await p.route(/assets\/app-core-/, (r) => (off ? r.fulfill({ status: 200, contentType: "text/html", body: "" }) : r.continue())); await p.goto(url); await p.getByText("couldn't load completely").waitFor(); off = false; await p.getByRole("button", { name: "Try again" }).click(); await p.locator(".hud, .modal").first().waitFor({ timeout: 25000 }); await c.close(); });
});
