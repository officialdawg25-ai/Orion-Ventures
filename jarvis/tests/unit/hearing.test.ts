import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ActionEngine, type Tool } from "../../src/core/engine";
import { soundsLike } from "../../src/core/hearing";
import { parse } from "../../src/core/intents";
import { similarity } from "../../src/core/match";
import { Assistant } from "../../src/main/assistant";
const key = (t: string) => JSON.stringify(parse(t, { phone: true })), like = (t: string, max?: number) => soundsLike(t, true, (a, b) => key(a) === key(b), max);

describe("misheard sentences", () => {
  // Left: what the speech models really wrote down for the sentence on the right.
  it.each([["Neat the sound.", "mute the sound"], ["You'd the sound.", "mute the sound"], ["Place a music.", "play some music"], ["Pasta music.", "pause the music"], ["But I miss it.", "what time is it"], ["What I miss it.", "what time is it"], ["Increase of all you.", "increase the volume"], ["Over the camera.", "open the camera"]])("%s", (heard, meant) => { const r = like(heard); expect(r && key(r)).toBe(key(meant)); });
  it.each(["the weather was nice today", "I need to call my mother", "we should buy some bread", "I missed the bus again", "turn left at the next street", "the camera shop is closed", "the sound of the sea", "can you hear me now", "yes", "what a beautiful house", "delete my documents", "shut down the computer", "close everything"])("leaves alone: %s", (s) => expect(like(s)).toBeNull());
  it("only ever offers harmless commands", async () => {
    const src = (await import("node:fs")).readFileSync("src/core/hearing.ts", "utf8"), lists = [...src.matchAll(/^const (?:SHARED|ON_PHONE|ON_COMPUTER) = (\[.*\]);$/gm)].map((m) => JSON.parse(m[1]) as string[]); expect(lists.flat().length).toBeGreaterThan(40);
    for (const [i, l] of lists.entries()) for (const s of l) for (const phone of i === 0 ? [true, false] : [i === 1]) { const p = parse(s, { phone }); expect(p.kind, s).not.toBe("unknown"); if (p.kind === "tools") for (const i of p.intents) expect(i.tool, s).toMatch(/^(volume|brightness|media|clock|system|torch|settings|app\.launch|web\.open_browser|screen\.screenshot|keys\.press)/); }
  });
  it("app names written apart", () => { expect(similarity("you tube", "YouTube")).toBeGreaterThan(0.9); expect(similarity("what's app", "WhatsApp")).toBeGreaterThan(0.9); expect(key("Open wife, my settings.")).toBe(key("open wifi settings")); });
});
it("the torch is only switched when on or off was heard", () => { for (const [t, on] of [["turn on the torch", true], ["torch", true], ["switch the flashlight off", false]] as const) expect(parse(t, { phone: true })).toMatchObject({ intents: [{ args: { on } }] }); expect(parse("to love the torch", { phone: true }).kind).toBe("unknown"); });
describe("the assistant", () => {
  const setup = (ai = false, more: object = {}) => {
    const did: string[] = [], said: string[] = [], asked: string[] = [], mk = (name: string, schema: z.ZodTypeAny = z.object({}).passthrough()): Tool => ({ name, description: name, schema, risk: 1, title: () => name, run: async (a: unknown) => { did.push(name + JSON.stringify(a)); return { ok: true, verified: true, say: "Done." }; } }) as unknown as Tool;
    const engine = new ActionEngine(["volume.mute", "app.launch", "clock.read", "workspace.open"].map((n) => mk(n)), { minExposureMs: 0, onChange: () => {} });
    const a = new Assistant({ engine, ai: ai ? ({ ready: true, cancel: () => {}, ask: async (q: string) => { asked.push(q); return { text: "Hm.", executions: [] }; } } as never) : null, aiEnabled: () => ai, knowsApp: async (n) => n === "spotify", honorific: () => "", say: (t) => said.push(t), hush() {}, ui: async () => null, activate() {}, onPhase() {}, onTurn() {}, listenFor() {}, followUpMs: () => 0, voiceActive: () => false, phone: { unavailable: () => null }, ...more });
    return { a, did, said, asked };
  };
  it("does what was meant when it was spoken", async () => { const s = setup(); await s.a.hear("Jarvis, neat the sound."); expect(s.did).toEqual(['volume.mute{"muted":true}']); });
  it("a workspace the user saved keeps its name, and any other is a place on the desk", async () => { const shown: string[] = [], desk = { understand: (t: string) => (/workspace/.test(t) ? { t: "workspace" } : null), handle: async (_c: unknown, t: string) => { shown.push(t); }, stop: () => false, interrupt: () => false, active: false }; const s = setup(false, { desk, ownWorkspace: (n: string) => n === "development" }); await s.a.hear("open the development workspace", "ui"); expect(s.did).toEqual(['workspace.open{"name":"development"}']); expect(shown).toEqual([]); await s.a.hear("open the engineering workspace", "ui"); expect(shown).toHaveLength(1); expect(s.did).toHaveLength(1); });
  it("does not guess at typed text", async () => { const s = setup(); await s.a.hear("neat the sound", "ui"); expect(s.did).toEqual([]); });
  it("leaves an app that exists alone, and one that doesn't is not invented", async () => { const s = setup(); await s.a.hear("Jarvis, open Spotify"); await s.a.hear("Jarvis, open quarterly budget"); expect(s.did).toEqual(['app.launch{"name":"spotify"}', 'app.launch{"name":"quarterly budget"}']); });
  it("with an AI connected, a loose match goes to the AI", async () => { const s = setup(true); await s.a.hear("Jarvis, with my visit."); expect(s.did).toEqual([]); expect(s.asked).toHaveLength(1); });
});
