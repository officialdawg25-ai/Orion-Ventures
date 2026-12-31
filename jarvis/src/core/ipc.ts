// Everything that can cross between the interface and the desktop process.
import type { Execution, Approver } from "./engine";
import type { UiCommand } from "./intents";
import type { PointerState } from "./gestures";
import type { Settings } from "./settings";
import type { Stats } from "../main/telemetry";
import type { Phase, Turn } from "../main/assistant";
import type { DeskEvent } from "./desk/types";
import type { Reading } from "./desk/watch";
import type { DeskRequest } from "./desk/requests";

export type SelfTest = { name: string; ok: boolean; detail: string };
export type Boot = { platform: string; version: string; settings: Settings; checks: SelfTest[]; aiReady: boolean; canStoreKey: boolean; firstRun: boolean; /** Tokens used with the AI model today. */ aiUsed?: number; keys?: Record<KeyName, boolean> };
/** Access keys other than the AI's. The interface can set or remove them, never read them. */
export type KeyName = "github" | "home";
export type Update = { version: string; url: string };
export type SpeechState = { ready: boolean; error: string | null; listening: boolean; vad: boolean; loadMs: number | null };
export type Overlay = { cursor: PointerState | null; approval: Execution | null; hold: number; cam: boolean; mic: boolean; desktop: boolean; engaged: boolean; caption: string; phase: Phase };
export type SensorState = { camera: boolean; mic: boolean; awake?: boolean };
/** Main -> interface */
export type Push =
  | { ch: "read"; v: Reading } | { ch: "phase"; v: Phase } | { ch: "turn"; v: Turn } | { ch: "exec"; v: Execution } | { ch: "stats"; v: Stats } | { ch: "speech"; v: SpeechState }
  | { ch: "say"; v: { id: number; text: string } } | { ch: "desk"; v: DeskEvent } | { ch: "hush"; v: null } | { ch: "ui"; v: { id: number; command: UiCommand } } | { ch: "activate"; v: string } | { ch: "clap"; v: null } | { ch: "hidden"; v: { desktop: boolean } } | { ch: "desktop"; v: boolean } | { ch: "sensors_off"; v: string } | { ch: "sensors_on"; v: null } | { ch: "settings"; v: Settings } | { ch: "update"; v: Update } | { ch: "overlay"; v: Overlay };
/** Interface -> main, with an answer */
export interface Calls {
  boot(): Promise<Boot>;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  setAiKey(key: string | null): Promise<{ ok: boolean; message: string }>;
  setKey(which: KeyName, key: string | null): Promise<{ ok: boolean; message: string }>;
  /** Somebody walked into view. */
  arrived(): Promise<void>;
  run(tool: string, args: unknown, source: "gesture" | "ui"): Promise<Execution>;
  hear(text: string): Promise<void>;
  approve(via: Approver): Promise<void>;
  reject(): Promise<void>;
  audit(): Promise<{ entries: any[]; verify: { ok: boolean; entries: number; brokenAt: number | null } }>;
  /** What the user does on the desk with a finger or a hand. */
  desk(r: DeskRequest): Promise<void>;
  signIn(email: string, password: string): Promise<{ ok: boolean; message: string }>;
  signOut(): Promise<void>;
  /** Stops speaking, presenting and thinking, at once. */
  interrupt(): Promise<void>;
  hide(): Promise<void>;
  desktopPointer(on: boolean): Promise<boolean>;
  pickFolder(): Promise<string | null>;
  appIcons(): Promise<{ name: string; id: string }[]>;
}
export type Pointer = { k: "move"; x: number; y: number } | { k: "down" | "up" } | { k: "wheel"; dx: number; dy: number };
export interface MicPort { level: number; readonly on: boolean; start(v: Settings["voice"]): Promise<void>; stop(): void }
export interface VoicePort { speaking: boolean; voices(): { name: string }[]; say(t: string, id: number): void; hush(): void }
/** Present when the interface runs on a phone, where one page holds both the interface and the assistant. */
export type Phone = {
  kind: "android" | "web";
  /** Panels this device has something to show in. */
  panels: string[];
  mic?: (ended: (why: string) => void) => MicPort;
  voice?: (cfg: () => Settings["voice"], onSpeaking: (on: boolean) => void, onSpoken: (id: number) => void, onWord: () => void) => VoicePort;
};
export interface Bridge extends Calls {
  phone?: Phone;
  audio(s: Float32Array): void; speaking(on: boolean): void; spoke(id: number): void; uiDone(id: number, say: string | null): void; pointer(p: Pointer): void; sensors(s: SensorState): void; overlay(o: Overlay): void;
  on(f: (p: Push) => void): () => void;
}
