import { useSyncExternalStore } from "react";
import type { Execution } from "../core/engine";
import type { PointerState } from "../core/gestures";
import type { Side } from "../core/hand";
import type { Boot, SpeechState, Update } from "../core/ipc";
import type { Settings } from "../core/settings";
import type { Phase, Turn } from "../main/assistant";
import type { Stats } from "../main/telemetry";
import { applyDesk, emptyDesk, type Desk, type DeskEvent } from "../core/desk/types";
import type { Trail } from "../core/desk/trail";
import type { Place } from "../core/desk/places";
import { isRoom } from "../core/desk/places";
import { freeSpot, type Area } from "./place";
import { compact, phone } from "./device";

export type PanelName = "system" | "apps" | "windows" | "files" | "projects" | "controls" | "conversation" | "activity" | "tracking" | "clock" | "settings" | "memory";
const ALL: { name: PanelName; label: string; w: number; h: number }[] = [
  { name: "system", label: "System", w: 380, h: 330 }, { name: "apps", label: "Applications", w: 420, h: 420 }, { name: "windows", label: "Windows", w: 400, h: 360 }, { name: "files", label: "Files", w: 420, h: 420 },
  { name: "projects", label: "Projects", w: 420, h: 380 }, { name: "controls", label: "Controls", w: 360, h: 300 }, { name: "conversation", label: "Conversation", w: 400, h: 380 }, { name: "activity", label: "Activity", w: 420, h: 380 },
  { name: "tracking", label: "Tracking", w: 380, h: 380 }, { name: "clock", label: "Clock", w: 300, h: 190 }, { name: "memory", label: "Memory", w: 440, h: 480 }, { name: "settings", label: "Settings", w: 520, h: 520 },
];
export const PANELS = phone ? ALL.filter((p) => phone!.panels.includes(p.name)) : ALL;
/** A window on the desk: one of the panels above, or a presentation. */
export type WindowName = PanelName | `view:${string}`;
export const viewId = (n: WindowName) => (n.startsWith("view:") ? n.slice(5) : null);
/** x and y are the window's centre as fractions of the view, w and h its size in pixels. `free`: lifted out of its place on a small screen. `moved`: somebody put it where it is. */
export type PanelState = { name: WindowName; x: number; y: number; scale: number; z: number; grabbed: boolean; w?: number; h?: number; min?: boolean; free?: boolean; moved?: boolean; /** Stays where it is, whatever else opens. */ pinned?: boolean };
export type SensorStatus = "off" | "starting" | "on" | "error";
export type Item = { kind: "file"; index: number; label: string } | { kind: "project"; name: string; label: string };
export type Menu = { x: number; y: number; hot: number; from: { x: number; y: number } };
export type VisionStats = { fps: number; inferMs: number; dark: boolean; motion: number; delegate: string };
export type State = {
  view: "boot" | "hud" | "holo"; hidden: boolean; desktop: boolean; boot: Boot | null; settings: Settings | null; phase: Phase; turns: Turn[]; execs: Execution[]; stats: Stats[]; speech: SpeechState;
  camera: SensorStatus; mic: SensorStatus; sensorError: { camera: string; mic: string }; speaking: boolean; caption: string; vision: VisionStats | null; hands: { side: Side; pose: string }[]; engaged: boolean; present: boolean | null; update: Update | null;
  panels: PanelState[]; focus: WindowName | null; desk: Desk; /** The window that fills the screen. */ full: WindowName | null; /** The one section shown large, by view. */ large: Record<string, string>; sheet: "menu" | "rooms" | "account" | `actions:${string}` | null; /** Is there a network connection at all? */ online: boolean; /** The course of the latest request. */ trail: Trail | null; menus: Partial<Record<Side, Menu>>; drag: { item: Item; side: Side } | null; approveHold: number; settingsOpen: boolean; onboarding: boolean; calibrating: boolean; ripple: number;
};
export const initial = (): State => ({
  view: "boot", hidden: false, desktop: false, boot: null, settings: null, phase: "idle", turns: [], execs: [], stats: [], speech: { ready: false, error: null, listening: false, vad: false, loadMs: null },
  camera: "off", mic: "off", sensorError: { camera: "", mic: "" }, speaking: false, caption: "", vision: null, hands: [], engaged: false, present: null, update: null, panels: [], focus: null, desk: emptyDesk(), full: null, large: {}, sheet: null, online: typeof navigator === "undefined" || navigator.onLine !== false, trail: null, menus: {}, drag: null, approveHold: 0, settingsOpen: false, onboarding: false, calibrating: false, ripple: 0,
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
/** Where windows were left, by name, and by subject for presentations. */
type Spot = Pick<PanelState, "x" | "y" | "scale" | "w" | "h">;
const KEY = "jarvis.windows"; let kept: { open: WindowName[]; spots: Record<string, Spot> } = { open: [], spots: {} };
try { const k = JSON.parse(localStorage.getItem(KEY) ?? "null"); if (k && Array.isArray(k.open) && k.spots) kept = k; } catch { /* first use, or storage is blocked */ }
const spotName = (n: WindowName, d: Desk) => { const v = viewId(n); return v ? `view.${d.views.find((x) => x.id === v)?.ask.topic ?? "overview"}` : n; };
let saving = 0; function keep() { clearTimeout(saving); saving = window.setTimeout(() => { const s = state; for (const p of s.panels) if (p.moved) kept.spots[spotName(p.name, s.desk)] = { x: p.x, y: p.y, scale: p.scale, w: p.w, h: p.h }; kept.open = s.panels.filter((p) => !viewId(p.name) && !p.min).map((p) => p.name); try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* nothing to keep it in */ } }, 400); }
/** The panels that were open last time. */
export const lastOpen = () => kept.open.filter((n) => PANELS.some((p) => p.name === n)) as PanelName[];
const fit = (s: Spot): Spot => ({ ...s, x: Math.max(0.05, Math.min(0.95, Number(s.x) || 0.5)), y: Math.max(0.12, Math.min(0.9, Number(s.y) || 0.5)), scale: Math.max(0.6, Math.min(2.2, Number(s.scale) || 1)) });

/** Room on the left for the menu rail of a large screen. */
export const RAIL = 92;
/** Where windows may go: clear of the bar on top, the rail on the left and the conversation at the bottom. */
export const area = (): Area => { const bar = document.querySelector(".holo > .bar")?.getBoundingClientRect().bottom ?? 60, dock = document.querySelector(".holo-dock")?.getBoundingClientRect().top; return { left: compact() ? 6 : RAIL, top: bar + 8, right: innerWidth - (compact() ? 6 : 14), bottom: Math.max(bar + 220, Math.min(dock && dock > innerHeight / 2 ? dock : innerHeight, compact() ? innerHeight : innerHeight - 206) - 10) }; };
/** On a wide screen a single window stands beside the core, so that both can be seen. */
export const beside = () => !compact() && innerWidth >= 1200;
/** Which place of the menu the user is in, going by what is in front. */
export function placeOf(s: State): Place | null {
  if (s.view !== "holo") return "intelligence"; const p = s.panels.filter((x) => !x.min).sort((a, b) => b.z - a.z)[0]; if (!p) return null; const id = viewId(p.name), v = id && s.desk.views.find((x) => x.id === id);
  if (v) { const t = v.ask.topic; return t === "portfolio" ? "portfolio" : t === "operations" ? "operations" : t === "research" ? "research" : isRoom(t) ? "workspaces" : v.ask.businesses.length === 1 || t === "overview" ? "portfolio" : null; }
  return p.name === "memory" ? "memory" : p.name === "conversation" ? "communications" : id ? null : "system";
}

/** Presentations nobody has moved share the width between them, and make room by putting away panels that are only there by default. */
function tile(l: PanelState[]): PanelState[] {
  const v = l.filter((p) => viewId(p.name) && !p.min && !p.moved && !p.pinned).sort((a, b) => a.z - b.z), show = v.slice(-3), n = show.length; if (!n) return l;
  return l.map((p) => { const i = show.indexOf(p); if (i >= 0) { const a = area(); if (n === 1 && beside()) a.left += Math.round((a.right - a.left) * 0.36); const cw = (a.right - a.left) / n; return { ...p, x: (a.left + cw * (i + 0.5)) / innerWidth, y: (a.top + a.bottom) / 2 / innerHeight, w: Math.min(n === 1 ? 760 : 660, cw - 12), h: Math.max(260, a.bottom - a.top), scale: 1 }; } return v.includes(p) || (!viewId(p.name) && !p.moved && !p.pinned) ? { ...p, min: true } : p; });
}
export function openPanel(name: WindowName, at?: { x: number; y: number }, by: "hand" | "default" = "hand") {
  set((s) => {
    const old = s.panels.find((p) => p.name === name), n = s.panels.length, was = kept.spots[spotName(name, s.desk)], small = compact();
    const spot: Spot = at ? { x: at.x, y: at.y, scale: old?.scale ?? 1 } : old ?? (was && !small ? fit(was) : { ...[{ x: 0.24, y: 0.34 }, { x: 0.76, y: 0.34 }, { x: 0.5, y: 0.32 }, { x: 0.26, y: 0.6 }, { x: 0.74, y: 0.6 }][n % 5], scale: 1 });
    // A panel that has no place yet goes where nothing is.
    if (!at && !old && !was && !small && !viewId(name)) { const d = ALL.find((x) => x.name === name)!, a = area(), b = freeSpot(d.w, d.h, s.panels.filter((p) => !p.min).map((p) => { const q = ALL.find((x) => x.name === p.name), w = (p.w ?? q?.w ?? 620) * p.scale, h = (p.h ?? q?.h ?? 640) * p.scale; return { x: p.x * innerWidth - w / 2, y: p.y * innerHeight - h / 2, w, h }; }), a); spot.x = (b.x + b.w / 2) / innerWidth; spot.y = (b.y + b.h / 2) / innerHeight; spot.w = b.w; spot.h = b.h; }
    else if ((!at || by === "default") && !old && !small) { const half = (ALL.find((x) => x.name === name)?.w ?? 0) / 2 + 12; spot.x = Math.max(half / innerWidth, Math.min(1 - half / innerWidth, spot.x)); }
    const p: PanelState = { ...old, ...spot, name, z: top(), grabbed: false, min: false, free: old?.free && !old.min, moved: (!!at && by === "hand") || old?.moved || (!!was && !small) }, l = [...s.panels.filter((x) => x.name !== name), p];
    return { panels: viewId(name) && !old && !small ? tile(l) : l, focus: name, full: s.full && s.full !== name ? (viewId(name) ? name : null) : s.full };
  }); keep();
}
export function closePanel(name: WindowName) { set((s) => ({ panels: s.panels.filter((p) => p.name !== name), focus: s.focus === name ? null : s.focus, full: s.full === name ? null : s.full })); keep(); }
export function patchPanel(name: WindowName, p: Partial<PanelState>) { set((s) => ({ panels: s.panels.map((x) => (x.name === name ? { ...x, ...p } : x)) })); keep(); }
export const minimise = (name: WindowName) => { patchPanel(name, { min: true }); set((s) => ({ full: s.full === name ? null : s.full, focus: s.focus === name ? null : s.focus })); };
/** On a small screen: the window that fills the space. */
export const docked = (l: PanelState[]) => l.filter((p) => !p.min && !p.free).sort((a, b) => b.z - a.z)[0];

/** One step of a presentation. A step that was already shown changes nothing. */
export function deskEvent(e: DeskEvent) {
  const old = state.desk, desk = applyDesk(old, e); if (desk === old) return;
  set((s) => ({ desk, panels: s.panels.filter((p) => !viewId(p.name) || desk.views.some((v) => v.id === viewId(p.name))), full: s.full && viewId(s.full) && !desk.views.some((v) => v.id === viewId(s.full!)) ? null : s.full }));
  if (e.t === "all") { for (const v of desk.views) if (!state.panels.some((p) => p.name === `view:${v.id}`)) openPanel(`view:${v.id}`); }
  else if (e.t === "view") { set((s) => { const l = { ...s.large }; delete l[e.view.id]; return { large: l }; }); openPanel(`view:${e.view.id}`); }
  else if (e.t === "act") {
    const n = `view:${e.view}` as const, large = (id?: string) => set((s) => { const l = { ...s.large }; if (id) l[e.view] = id; else delete l[e.view]; return { large: l }; });
    if (e.do === "close") return; if (e.do === "minimise") { minimise(n); return; } if (e.do === "pin" || e.do === "unpin") { patchPanel(n, { pinned: e.do === "pin" }); return; }
    openPanel(n); if (e.do === "restore") { large(); set({ full: null }); } else if (e.do === "expand") { if (e.section) large(e.section); else set({ full: n }); } else if (e.do === "full" || e.do === "present") { if (e.section) large(e.section); set({ full: n }); }
  }
}

/** Pointers change up to 60 times a second, so they bypass React. */
export const live: { pointers: PointerState[]; hands: import("../core/hand").RawHand[]; aspect: number; micLevel: () => number; /** When the voice began its latest word. */ word: number; /** The core as it was last measured. */ core?: { fps: number; tier: number; size: string }; latencyMs: number; at: number; calm: boolean; unused: boolean; /** Android itself says that it needs too long for a picture of the app. */ strained?: boolean; /** Something of the phone's own lies over the app. */ covered: boolean } = { covered: false, calm: false, unused: false, pointers: [], hands: [], aspect: 16 / 9, micLevel: () => 0, word: 0, latencyMs: 0, at: 0 };
