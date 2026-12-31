import { z } from "zod";
import { ACTIONS, DEFAULT_GESTURES, GESTURES } from "./gestures";
import { DEFAULT_REGION } from "./filter";

const action = z.enum(ACTIONS as [string, ...string[]]);
const G = DEFAULT_GESTURES;
const gestures = z.object({
  minScore: z.number().min(0.3).max(0.99).default(G.minScore), minPose: z.number().min(0.1).max(0.95).default(G.minPose),
  pinchOn: z.number().min(0.1).max(0.5).default(G.pinchOn), pinchOff: z.number().min(0.2).max(0.8).default(G.pinchOff),
  dwellMs: z.number().min(40).max(500).default(G.dwellMs), palmHoldMs: z.number().min(150).max(3000).default(G.palmHoldMs), fistHoldMs: z.number().min(150).max(3000).default(G.fistHoldMs), thumbHoldMs: z.number().min(150).max(3000).default(G.thumbHoldMs),
  tapMaxMs: z.number().min(120).max(900).default(G.tapMaxMs), dragStart: z.number().min(0.005).max(0.1).default(G.dragStart), doubleMs: z.number().min(200).max(1000).default(G.doubleMs),
  lostGraceMs: z.number().min(0).max(1000).default(G.lostGraceMs), cooldownMs: z.number().min(0).max(3000).default(G.cooldownMs),
  smoothing: z.number().min(0).max(1).default(G.smoothing), scrollGain: z.number().min(0.1).max(5).default(G.scrollGain),
  minDistanceM: z.number().min(0.05).max(2).default(G.minDistanceM), maxDistanceM: z.number().min(0.3).max(6).default(G.maxDistanceM),
  dominant: z.enum(["Left", "Right", "Either"]).default(G.dominant), requireEngage: z.boolean().default(G.requireEngage),
  map: z.object(Object.fromEntries(GESTURES.map((g) => [g, action.default(G.map[g])])) as Record<string, z.ZodType>).prefault({}),
});
const name = z.string().trim().min(1).max(80);
export const Settings = z.object({
  gestures: gestures.prefault({}),
  region: z.object({ x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() }).default(DEFAULT_REGION),
  camera: z.object({ allowed: z.boolean().default(false), deviceId: z.string().default(""), autoStart: z.boolean().default(false), maxFps: z.number().min(5).max(60).default(30), delegate: z.enum(["auto", "GPU", "CPU"]).default("auto"), presence: z.boolean().default(false), welcome: z.boolean().default(false), mirrorDim: z.number().min(0).max(1).default(0.45) }).prefault({}),
  voice: z.object({ allowed: z.boolean().default(false), deviceId: z.string().default(""), listenOnStart: z.boolean().default(false), wakeSensitivity: z.number().min(0).max(1).default(0.8), followUpMs: z.number().min(0).max(20000).default(6000), voiceName: z.string().default(""), rate: z.number().min(0.5).max(2).default(1.05), speak: z.boolean().default(true), honorific: z.string().max(20).default("sir"), /** open: after "Jarvis" the conversation goes on without it. wake: every request starts with it. */ mode: z.enum(["open", "wake"]).default("open") }).prefault({}),
  desk: z.object({ /** Say only the most important part of a presentation. */ brief: z.boolean().default(false), /** Show company figures without saying them aloud. */ quietFigures: z.boolean().default(false) }).prefault({}),
  /** Phones: minutes without a hand, a touch or a command before the camera stops and the screen may switch off. 0 is never. */
  care: z.object({ restMin: z.number().min(0).max(120).default(5) }).prefault({}),
  clap: z.object({ enabled: z.boolean().default(true), sensitivity: z.number().min(0).max(1).default(0.5), count: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2) }).prefault({}),
  desktop: z.object({ pointer: z.boolean().default(false), openAtLogin: z.boolean().default(false), checkUpdates: z.boolean().default(true) }).prefault({}),
  ai: z.object({ enabled: z.boolean().default(true), model: z.string().default("claude-opus-5-6"), effort: z.enum(["low", "medium", "high"]).default("low"), /** Companies the model may not read about. */ hidden: z.array(z.string().max(20)).max(8).default([]), /** May it be given money and member counts? */ figures: z.boolean().default(true), /** Tokens a day, counted here. 0 is no limit. */ dailyTokens: z.number().int().min(0).max(100_000_000).default(1_000_000) }).prefault({}),
  projectRoots: z.array(z.string()).default([]),
  projects: z.array(z.object({ name, path: z.string().min(1) })).default([]),
  workspaces: z.array(z.object({ name, apps: z.array(name).max(12).default([]), projects: z.array(name).max(6).default([]) })).default([]),
  githubOwner: z.string().regex(/^[A-Za-z0-9-]*$/).default(""),
  /** What "my music" means: a file in the music folder, or an https address such as a playlist. */
  music: z.string().trim().max(500).default(""),
  /** The address of the user's own Home Assistant. Its key is stored apart, encrypted. */
  homeUrl: z.string().trim().max(200).default(""),
  onboarded: z.boolean().default(false),
});
export type Settings = z.infer<typeof Settings>;
/** How long the microphone takes requests without "Jarvis" after an exchange. */
export const listenMs = (v: Settings["voice"]) => (v.mode === "open" ? 180_000 : v.followUpMs);
export const defaultSettings = (): Settings => Settings.parse({});
/** Bad fields fall back to their defaults one section at a time, so a damaged file never stops the app. */
export function loadSettings(raw: unknown): Settings {
  const whole = Settings.safeParse(raw); if (whole.success) return whole.data;
  const out: Record<string, unknown> = {};
  if (raw && typeof raw === "object") for (const [k, sch] of Object.entries(Settings.shape)) { const r = (sch as z.ZodType).safeParse((raw as Record<string, unknown>)[k]); if (r.success) out[k] = r.data; }
  return Settings.parse(out);
}
