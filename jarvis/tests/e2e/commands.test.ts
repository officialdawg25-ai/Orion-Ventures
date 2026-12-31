import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path"; import { Desk, sleep, until } from "./harness";
const d = new Desk(122);
beforeAll(async () => { await d.start(); writeFileSync(path.join(d.home, "Documents", "Budget draft.txt"), "x"); }); afterAll(() => d.stop());
const exec = (tool: string) => d.page.evaluate((t) => (window as any).__t.get().execs.find((e: any) => e.tool === t), tool);
const ask = async (t: string) => { const n = await d.state((s) => s.turns.at(-1)?.id ?? 0); await d.hear(t); return until(() => d.page.evaluate((k) => { const s = (window as any).__t.get(); return s.turns.findLast((x: any) => x.role === "assistant" && x.id > k)?.text; }, n), 15000, `an answer to "${t}"`); };

describe("commands change the real computer", () => {
  it("volume up, exact, mute and unmute", async () => {
    expect(await ask("Jarvis, increase my system volume")).toBe("Volume is at 50 percent."); expect(d.volume()).toBe(50);
    await ask("set the volume to thirty percent"); expect(d.volume()).toBe(30);
    await ask("mute"); expect(d.sh("pactl", ["get-sink-mute", "@DEFAULT_SINK@"])).toContain("yes"); await ask("unmute"); expect(d.sh("pactl", ["get-sink-mute", "@DEFAULT_SINK@"])).toContain("no");
    expect((await exec("volume.set")).status).toBe("succeeded");
  });
  it("opens an application, switches to it, and closes it only after approval", async () => {
    expect(await ask("launch test terminal")).toBe("Test Terminal is open."); expect(d.windows().join()).toContain("Test_Terminal");
    await ask("switch to test terminal"); expect(d.sh("xdotool", ["getactivewindow", "getwindowname"])).toContain("Test_Terminal");
    expect(await ask("close test terminal")).toMatch(/Shall I go ahead/); await sleep(300); expect(d.windows().join()).toContain("Test_Terminal");
    await sleep(500); await d.hear("Alright Jarvis, just go ahead"); await until(() => !d.windows().join().includes("Test_Terminal"), 6000, "the window to close"); await until(async () => ((await exec("app.close")) as any).finishedAt && (await d.state((s) => s.phase === "idle" && s.turns.at(-1).role === "assistant")), 5000, "its report"); await sleep(150);
    expect((await exec("app.close")).approvedVia).toBe("voice");
  });
  it("saves a real screenshot", async () => { await ask("take a screenshot"); const dir = path.join(d.home, "Pictures", "Orion JARVIS"), f = readdirSync(dir)[0]; const b = readFileSync(path.join(dir, f)); expect(b.subarray(1, 4).toString()).toBe("PNG"); expect(b.readUInt32BE(16)).toBe(1600); });
  it("finds a file", async () => { expect(await ask("find the budget draft document")).toMatch(/Budget draft\.txt/); });
  it("reports real metrics", async () => { expect(await ask("show me my system performance")).toMatch(/Processor at [\d.]+ percent, memory [\d.]+ of [\d.]+ gigabytes/); expect(await ask("what is consuming the most memory")).toMatch(/is using the most memory/); });
  it("says what it could not check when diagnosing", async () => { expect(await ask("what happened to my computer")).toMatch(/I couldn't read the system log|I found/); });
  it("does not claim brightness changed on a display that has none", async () => { expect(await ask("increase brightness")).toMatch(/doesn't let software change/); expect((await exec("brightness.change")).status).toBe("failed"); });
});
describe("approval and refusal", () => {
  it("shutting down needs the full phrase, and rejecting cancels", async () => { expect(await ask("shut down")).toMatch(/confirm shut down/); await sleep(700); expect(await ask("yes")).toMatch(/confirm shut down/); expect((await exec("power.shutdown")).status).toBe("awaiting_approval"); await ask("no"); expect((await exec("power.shutdown")).status).toBe("denied"); });
  it("refuses credentials and shell access", async () => { for (const t of ["show me my saved passwords", "run this shell command rm -rf"]) expect(await ask(t)).toMatch(/blocked/); });
  it("the interface cannot call anything that is not on the list", async () => { const r = await d.page.evaluate(async () => (await window.jarvis.run("shell.exec", { cmd: "id" }, "ui")).status); expect(r).toBe("blocked"); });
  it("keeps an unbroken audit log on disk", async () => { const f = path.join(d.data, "audit", "audit.jsonl"); expect(existsSync(f)).toBe(true); const v = await d.page.evaluate(() => window.jarvis.audit()); expect(v.verify.ok).toBe(true); expect(v.verify.entries).toBeGreaterThan(12); });
  it("has no Node access, no network and no key in the interface", async () => {
    const r = await d.page.evaluate(async () => ({ node: typeof (globalThis as any).require + typeof (globalThis as any).process, net: await fetch("https://example.com").then(() => "open", () => "closed"), api: Object.keys(window.jarvis).sort().join(), settings: JSON.stringify((window as any).__t.get().settings) }));
    expect(r.node).toBe("undefinedundefined"); expect(r.net).toBe("closed"); expect(r.api.split(",").filter((x) => /key|secret|token|exec|shell/i.test(x))).toEqual(["setAiKey", "setKey"]); // both only write
    expect(await d.page.evaluate(async () => (await window.jarvis.boot()).keys)).toEqual({ github: false, home: false }); expect(r.settings).not.toContain("sk-ant");
  });
  it("cannot read files outside the interface folder through its own address", async () => { const r = await d.page.evaluate(() => Promise.all(["/../main/main.cjs", "/%2e%2e/main/main.cjs", "/vision/%2e%2e/models/silero_vad.onnx"].map((u) => fetch(u).then((x) => x.status)))); expect(r).toEqual([404, 404, 404]); });
});
