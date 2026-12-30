import { useSyncExternalStore } from "react";
import type { Execution } from "../core/engine";
import type { PointerState } from "../core/gestures";
import type { Side } from "../core/hand";
import type { Boot, SpeechState, Update } from "../core/ipc";
import type { Settings } from "../core/settings";
import type { Phase, Turn } from "../main/assistant";
import type { Stats } from "../main/telemetry";
import { narrow, phone } from "./device";

export type PanelName = "system" | "apps" | "windows" | "files" | "projects" | "controls" | "conversation" | "activity" | "tracking" | "clock" | "settings";
const ALL: { name: PanelName; label: string; w: number; h: number }[] = [
  { name: "system", label: "System", w: 380, h: 330 }, { name: "apps", label: "Applications", w: 420, h: 420 }, { name: "windows", label: "Windows", w: 400, h: 360 }, { name: "files", label: "Files", w: 420, h: 420 },
  { name: "projects", label: "Projects", w: 420, h: 380 }, { name: "controls", label: "Controls", w: 360, h: 300 }, { name: "conversation", label: "Conversation", w: 400, h: 380 }, { name: "activity", label: "Activity", w: 420, h: 380 },
  { name: "tracking", label: "Tracking", w: 380, h: 380 }, { name: "clock", label: "Clock", w: 300, h: 190 }, { name: "settings", label: "Settings", w: 520, h: 520 },
];
export const PANELS = phone ? ALL.filter((p) => phone!.panels.includes(p.name)) : ALL;
/** x and y are the panel's centre as fractions of the view. */
export type PanelState = { name: PanelName; x: number; y: number; scale: number; z: number; grabbed: boolean };
export type SensorStatus = "off" | "starting" | "on" | "error";
export type Item = { kind: "file"; index: number; label: string } | { kind: "project"; name: string; label: string };
export type Menu = { x: number; y: number; hot: number; from: { x: number; y: number } };
export type VisionStats = { fps: number; inferMs: number; dark: boolean; motion: number; delegate: string };
export type State = {
  view: "boot" | "hud" | "holo"; hidden: boolean; desktop: boolean; boot: Boot | null; settings: Settings | null; phase: Phase; turns: Turn[]; execs: Execution[]; stats: Stats[]; speech: SpeechState;
  camera: SensorStatus; mic: SensorStatus; sensorError: { camera: string; mic: string }; speaking: boolean; caption: string; vision: VisionStats | null; hands: { side: Side; pose: string }[]; engaged: boolean; present: boolean | null; update: Update | null;
  panels: PanelState[]; focus: PanelName | null; menus: Partial<Record<Side, Menu>>; drag: { item: Item; side: Side } | null; approveHold: number; settingsOpen: boolean; onboarding: boolean; calibrating: boolean; ripple: number;
};
export const initial = (): State => ({
  view: "boot", hidden: false, desktop: false, boot: null, settings: null, phase: "idle", turns: [], execs: [], stats: [], speech: { ready: false, error: null, listening: false, vad: false, loadMs: null },
  camera: "off", mic: "off", sensorError: { camera: "", mic: "" }, speaking: false, caption: "", vision: null, hands: [], engaged: false, present: null, update: null, panels: [], focus: null, menus: {}, drag: null, approveHold: 0, settingsOpen: false, onboarding: false, calibrating: false, ripple: 0,
});
let state = initial(); const subs = new Set<() => void>();
export const get = () => state;
export function set(p: Partial<State> | ((s: State) => Partial<State>)) { state = { ...state, ...(typeof p === "function" ? p(state) : p) }; for (const f of subs) f(); }
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useStore<T>(sel: (s: State) => T): T { return useSyncExternalStore(subscribe, () => sel(state)); }

export const pending = (s: State): Execution | null => { const e = s.execs[0]; return s.execs.find((x) => x.status === "awaiting_approval") ?? (e?.status === "awaiting_approval" ? e : null); };
export function putExec(e: Execution) { set((s) => { const i = s.execs.findIndex((x) => x.id === e.id); return { execs: i >= 0 ? s.execs.map((x, k) => (k === i ? e : x)) : [e, ...s.execs].slice(0, 80) }; }); }

let z = 1;
export const top = () => ++z;
export function openPanel(name: PanelName, at?: { x: number; y: number }) {
  set((s) => {
    const old = s.panels.find((p) => p.name === name), n = s.panels.length;
    // A phone screen has room for one panel under the other.
    if (narrow()) { const up = !s.panels.some((p) => p.name !== name && p.y < 0.45), keep = s.panels.filter((x) => x.name !== name).sort((a, b) => b.z - a.z).slice(0, 1); return { panels: [...keep, { name, x: 0.5, y: at?.y ?? (up ? 0.29 : 0.64), scale: 1, z: top(), grabbed: false }], focus: name }; }
    const spot = at ?? old ?? [{ x: 0.24, y: 0.34 }, { x: 0.76, y: 0.34 }, { x: 0.5, y: 0.32 }, { x: 0.26, y: 0.66 }, { x: 0.74, y: 0.66 }][n % 5];
    const p: PanelState = { name, x: spot.x, y: spot.y, scale: old?.scale ?? 1, z: top(), grabbed: false };
    return { panels: [...s.panels.filter((x) => x.name !== name), p], focus: name };
  });
}
export const closePanel = (name: PanelName) => set((s) => ({ panels: s.panels.filter((p) => p.name !== name), focus: s.focus === name ? null : s.focus }));
export const patchPanel = (name: PanelName, p: Partial<PanelState>) => set((s) => ({ panels: s.panels.map((x) => (x.name === name ? { ...x, ...p } : x)) }));

/** Pointers change up to 60 times a second, so they bypass React. */
export const live: { pointers: PointerState[]; hands: import("../core/hand").RawHand[]; aspect: number; micLevel: () => number; latencyMs: number; at: number; calm: boolean; unused: boolean } = { calm: false, unused: false, pointers: [], hands: [], aspect: 16 / 9, micLevel: () => 0, latencyMs: 0, at: 0 };
