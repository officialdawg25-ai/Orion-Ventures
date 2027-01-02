// Opens the page at its real internet address, the way a phone does. JARVIS_URL says where.
import { mkdirSync, readFileSync } from "node:fs"; import path from "node:path";
import { chromium, devices, type Browser } from "playwright"; import { afterAll, beforeAll, expect, it } from "vitest";
import { handVideo } from "../fixtures/hands";
const url = process.env.JARVIS_URL!, built = /assets\/index-[\w-]+\.js/.exec(readFileSync("dist/mobile/index.html", "utf8"))![0]; let b: Browser;
beforeAll(async () => {
  mkdirSync("test-results/live", { recursive: true }); const video = await handVideo();
  for (let i = 0, last = ""; ; i++) { try { const r = await fetch(url, { cache: "no-store" }); last = `${r.status}`; const page = r.ok && (await r.text()).includes(built), js = page && (await fetch(new URL(built, url), { cache: "no-store" })).headers.get("content-type"); if (js && /javascript/.test(js)) break; if (page) last = `the page is new but its script is ${js}`; } catch (e) { last = String(e); } if (i > 60) throw new Error(`${url} does not serve this version (${last})`); await new Promise((r) => setTimeout(r, 10000)); }
  b = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${path.resolve(video)}`, "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"] });
}, 700000);
afterAll(() => b?.close());
it("opens, obeys a typed command and tracks a hand", async () => {
  const c = await b.newContext({ ...devices["Pixel 7"], permissions: ["camera", "microphone"] }), p = await c.newPage(), errors: string[] = []; p.on("pageerror", (e) => errors.push(String(e))); p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await p.addInitScript(() => localStorage.setItem("jarvis.settings", JSON.stringify({ onboarded: true, camera: { allowed: true }, voice: { allowed: true, honorific: "" } })));
  // Right after an update some parts can be missing for a moment. The page then loads itself again, and only the errors of the load that worked count.
  let loads = 0; p.on("framenavigated", (f) => { if (f === p.mainFrame()) { loads++; errors.length = 0; } });
  const r = await p.goto(url); expect(r!.status()).toBe(200); expect(r!.headers()["content-security-policy"]).toContain("default-src 'none'"); expect(r!.headers()["permissions-policy"]).toContain("camera=(self)");
  await p.locator(".hud").waitFor({ timeout: 90000 }).catch(async (e) => { await p.screenshot({ path: "test-results/live/failed.png" }); throw new Error(`${e.message}\nErrors: ${errors.join(" | ")}\nShown: ${(await p.locator("body").innerText()).slice(0, 400)}`); }); const said = await p.evaluate(async () => { const out: string[] = []; const off = window.jarvis.on((x) => { if (x.ch === "turn" && x.v.role === "assistant") out.push(x.v.text); }); await window.jarvis.hear("what time is it"); off(); return out; }); expect(said.join(" ")).toMatch(/\d+[:. ]\d\d/);
  await p.screenshot({ path: "test-results/live/home.png" }); await p.locator(".dock button", { hasText: /holo/i }).click(); await expect.poll(() => p.locator("button.sensor").first().innerText(), { timeout: 30000 }).toBe("Camera on"); // opening the desk starts it
  await p.getByRole("button", { name: "Menu", exact: true }).click(); await p.locator(".sheet .tools button", { hasText: "Tracking" }).click(); await expect.poll(() => p.locator(".panel").allInnerTexts().then((t) => t.join(" ")), { timeout: 60000 }).toMatch(/[1-9]\d* frames a second/); await p.screenshot({ path: "test-results/live/holo.png" });
  expect(errors.filter((e) => !/XNNPACK|INFO|W\d{4}/.test(e))).toEqual([]); process.stderr.write(`OPENED ${url} serving ${built}, after ${loads} load(s)\n`);
}, 240000);
it("presents the companies with what the real internet says about them now", async () => {
  const c = await b.newContext({ ...devices["Pixel 7"] }), p = await c.newPage(); await p.addInitScript(() => localStorage.setItem("jarvis.settings", JSON.stringify({ onboarded: true, voice: { honorific: "" } }))); await p.goto(url); await p.locator(".hud").waitFor({ timeout: 90000 });
  await p.evaluate(() => { const w = window as any; w.__a = []; window.jarvis.on((x) => { if (x.ch === "turn" && x.v.role === "assistant") w.__a.push(x.v.text); }); void window.jarvis.hear("show me VYBE"); }); const t = Date.now();
  await p.locator(".part.ready").first().waitFor({ timeout: 40000 }); process.stderr.write(`first picture after ${Date.now() - t} ms\n`); await expect.poll(() => p.locator(".sources .live").count(), { timeout: 40000 }).toBeGreaterThan(1); await p.locator(".presence.presenting, .presence.speaking").waitFor({ state: "detached", timeout: 90000 });
  await p.screenshot({ path: "test-results/live/desk.png" }); process.stderr.write(`SAID ${JSON.stringify(await p.evaluate(() => (window as any).__a))}\nSOURCES ${(await p.locator(".sources").allInnerTexts()).join(" | ").replace(/\s+/g, " ")}\nSHOWN ${(await p.locator(".panel.view").first().innerText()).replace(/\s+/g, " ").slice(0, 1500)}\n`);
}, 240000);
