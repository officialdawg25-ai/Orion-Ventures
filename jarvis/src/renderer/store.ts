import { useSyncExternalStore } from "react";
import type { Execution } from "../core/engine";
import type { PointerState } from "../core/gestures";
import type { Side } from "../core/hand";
import type { Boot, SpeechState, Update } from "../core/ipc";
import type { Settings } from "../core/settings";
import type { Phase, Turn } from "../main/assistant";
import type { Stats } from "../main/telemetry";
import { applyDesk, emptyDesk, type Desk, type DeskEvent, type Mode } from "../core/desk/types";
import type { Service } from "../core/desk/watch";
import { grid, inside, settle, type Box } from "../core/layout";
import type { Trace } from "../core/trace";
import { compact, phone, roomy } from "./device";

export type PanelName = "system" | "apps" | "windows" | "files" | "projects" | "controls" | "conversation" | "activity" | "tracking" | "clock" | "settings";
const ALL: { name: PanelName; label: string; w: number; h: number }[] = [
  { name: "system", label: "System", w: 380, h: 330 }, { name: "apps", label: "Applications", w: 420, h: 420 }, { name: "windows", label: "Windows", w: 400, h: 360 }, { name: "files", label: "Files", w: 420, h: 420 },
  { name: "projects", label: "Projects", w: 420, h: 380 }, { name: "controls", label: "Controls", w: 360, h: 300 }, { name: "conversation", label: "Conversation", w: 400, h: 380 }, { name: "activity", label: "Activity", w: 420, h: 380 },
  { name: "tracking", label: "Tracking", w: 380, h: 380 }, { name: "clock", label: "Clock", w: 300, h: 190 }, { name: "settings", label: "Settings", w: 520, h: 520 },
];
export const PANELS = phone ? ALL.filter((p) => phone!.panels.includes(p.name)) : ALL;
/** A window on the desk: one of the panels above, or a presentation. */
export type WindowName = PanelName | `view:${string}`;
export const viewId = (n: WindowName) => (n.startsWith("view:") ? n.slice(5) : null);
/** x and y are the window's centre as fractions of the view, w and h its size in pixels. `free`: lifted out of its place on a small screen. `moved`: somebody put it where it is. `ws`: the workspace it belongs to. `pin`: stays in every workspace, where it is. `fold`: only its title shows. */
export type PanelState = { name: WindowName; x: number; y: number; scale: number; z: number; grabbed: boolean; w?: number; h?: number; min?: boolean; free?: boolean; moved?: boolean; ws?: Mode; pin?: boolean; fold?: boolean };
export type SensorStatus = "off" | "starting" | "on" | "error";
export type Item = { kind: "file"; index: number; label: string } | { kind: "project"; name: string; label: string };
export type Menu = { x: number; y: number; hot: number; from: { x: number; y: number } };
export type VisionStats = { fps: number; inferMs: number; dark: boolean; motion: number; delegate: string };
export type State = {
  view: "boot" | "hud" | "holo"; hidden: boolean; desktop: boolean; boot: Boot | null; settings: Settings | null; phase: Phase; turns: Turn[]; execs: Execution[]; stats: Stats[]; speech: SpeechState;
  camera: SensorStatus; mic: SensorStatus; sensorError: { camera: string; mic: string }; speaking: boolean; caption: string; vision: VisionStats | null; hands: { side: Side; pose: string }[]; engaged: boolean; present: boolean | null; update: Update | null;
  panels: PanelState[]; focus: WindowName | null; desk: Desk; /** The window that fills the screen. */ full: WindowName | null; /** The one section shown large, by view. */ large: Record<string, string>; sheet: "more" | "account" | "workspaces" | "window" | null; /** The workspace on show. Null is the open desk. */ ws: Mode | null; trace: Trace | null; /** The device itself says there is no connection. */ offline: boolean; /** Tokens used with the AI model today. */ aiUsed: number; menus: Partial<Record<Side, Menu>>; drag: { item: Item; side: Side } | null; approveHold: number; settingsOpen: boolean; onboarding: boolean; calibrating: boolean; ripple: number;
};
export const initial = (): State => ({
  view: "boot", hidden: false, desktop: false, boot: null, settings: null, phase: "idle", turns: [], execs: [], stats: [], speech: { ready: false, error: null, listening: false, vad: false, loadMs: null },
  camera: "off", mic: "off", sensorError: { camera: "", mic: "" }, speaking: false, caption: "", vision: null, hands: [], engaged: false, present: null, update: null, panels: [], focus: null, desk: emptyDesk(), full: null, large: {}, sheet: null, ws: null, trace: null, offline: typeof navigator !== "undefined" && navigator.onLine === false, aiUsed: 0, menus: {}, drag: null, approveHold: 0, settingsOpen: false, onboarding: false, calibrating: false, ripple: 0,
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
/** The windows of the workspace on show, and those pinned everywhere. */
export const here = (s: State) => s.panels.filter((p) => p.pin || p.ws === (s.ws ?? undefined));
/** The part of the screen where windows may lie: never over the bar, the navigation, the core or the command line. */
export function stage(): Box { const w = innerWidth, h = innerHeight; return roomy() ? { x: 96 + 336 + 16, y: 68, w: w - 96 - 336 - 32, h: h - 68 - 16 } : { x: 8, y: 64, w: w - 16, h: h - 64 - (compact() ? 172 : 212) }; }
const sizeOf = (p: PanelState) => { const d = ALL.find((x) => x.name === p.name); return { w: (p.w ?? d?.w ?? 620) * p.scale, h: p.fold ? 50 : (p.h ?? d?.h ?? 640) * p.scale }; };
export const boxOf = (p: PanelState): Box => { const { w, h } = sizeOf(p); return { x: p.x * innerWidth - w / 2, y: p.y * innerHeight - h / 2, w, h }; };
/** After a window was moved, resized or opened: inside the stage, and not on top of another one while there is room beside it. */
export function rest(name: WindowName, /** Somebody put it there on purpose: nudge it off its neighbour, but never send it back. */ far = 120) {
  const p = state.panels.find((x) => x.name === name); if (!p || p.min) return; const small = compact(), others = small ? [] : here(state).filter((x) => x.name !== name && !x.min).map(boxOf), area = stage(); let was = boxOf(p); const wide = was.w > area.w * 0.85, away = Math.abs(inside(was, area).x - was.x);
  // A window that fills the stage has nowhere to go. Pulled aside, it becomes narrow enough to stay where it was let go.
  if (!small && wide && away > 40 && far < Infinity) was = { ...was, w: area.w * 0.68, x: was.x > area.x ? was.x : was.x + was.w - area.w * 0.68 };
  const b = settle(was, others, area, 12, far), k = p.scale;
  patchPanel(name, { x: (b.x + b.w / 2) / innerWidth, y: (b.y + b.h / 2) / innerHeight, ...(b.w < boxOf(p).w - 0.5 ? { w: b.w / k } : {}), ...(b.h < was.h - 0.5 && !p.fold ? { h: b.h / k } : {}) });
}
const fit = (s: Spot): Spot => ({ ...s, x: Math.max(0.05, Math.min(0.95, Number(s.x) || 0.5)), y: Math.max(0.12, Math.min(0.9, Number(s.y) || 0.5)), scale: Math.max(0.6, Math.min(2.2, Number(s.scale) || 1)) });

/** Presentations nobody has moved share the stage between them, and make room by putting away panels that are only there by default. */
function tile(l: PanelState[], ws: Mode | null): PanelState[] {
  const mine = (p: PanelState) => p.ws === (ws ?? undefined) && !p.pin, v = l.filter((p) => mine(p) && viewId(p.name) && !p.min && !p.moved).sort((a, b) => a.z - b.z), area = stage(), most = Math.max(1, Math.min(3, Math.floor(area.w / 380))), show = v.slice(-most), n = show.length; if (!n) return l;
  const g = grid(n, area); return l.map((p) => { const i = show.indexOf(p); if (i >= 0) { const b = g[i], w = n === 1 && !p.ws ? Math.min(980, b.w) : b.w; return { ...p, x: (b.x + b.w / 2) / innerWidth, y: (b.y + b.h / 2) / innerHeight, w, h: b.h, scale: 1, fold: false }; } return mine(p) && (v.includes(p) || (!viewId(p.name) && !p.moved)) ? { ...p, min: true } : p; });
}
export function openPanel(name: WindowName, at?: { x: number; y: number }, by: "hand" | "default" = "hand") {
  set((s) => {
    const old = s.panels.find((p) => p.name === name), n = s.panels.length, was = kept.spots[spotName(name, s.desk)], small = compact();
    const spot: Spot = at ? { x: at.x, y: at.y, scale: old?.scale ?? 1 } : old ?? (was && !small ? fit(was) : { ...[{ x: 0.24, y: 0.34 }, { x: 0.76, y: 0.34 }, { x: 0.5, y: 0.32 }, { x: 0.26, y: 0.6 }, { x: 0.74, y: 0.6 }][n % 5], scale: 1 });
    if (!at && !old && !was && !small) { const a = stage(); spot.x = (a.x + spot.x * a.w) / innerWidth; spot.y = (a.y + spot.y * 1.3 * a.h) / innerHeight; }
    const p: PanelState = { ...old, ...spot, name, z: top(), grabbed: false, min: false, fold: false, ws: old ? old.ws : (s.ws ?? undefined), free: old?.free && !old.min, moved: (!!at && by === "hand") || old?.moved || (!!was && !small) }, l = [...s.panels.filter((x) => x.name !== name), p];
    return { panels: viewId(name) && !old && !small ? tile(l, s.ws) : l, ws: p.pin ? s.ws : (p.ws ?? null), focus: name, full: s.full && s.full !== name ? (viewId(name) ? name : null) : s.full };
  }); if (!compact()) rest(name, at ? 120 : Infinity); keep();
}
export function closePanel(name: WindowName) { set((s) => ({ panels: s.panels.filter((p) => p.name !== name), focus: s.focus === name ? null : s.focus, full: s.full === name ? null : s.full })); left(); keep(); }
/** A workspace with nothing in it any more is left by itself. */
function left() { set((s) => (s.ws && !s.panels.some((p) => p.ws === s.ws) ? { ws: null } : {})); }
export function patchPanel(name: WindowName, p: Partial<PanelState>) { set((s) => ({ panels: s.panels.map((x) => (x.name === name ? { ...x, ...p } : x)) })); keep(); }
export const minimise = (name: WindowName) => { patchPanel(name, { min: true }); set((s) => ({ full: s.full === name ? null : s.full, focus: s.focus === name ? null : s.focus })); };
/** On a small screen: the window that fills the space. */
export const docked = (l: PanelState[]) => l.filter((p) => !p.min && !p.free).sort((a, b) => b.z - a.z)[0];

/** One step of a presentation. A step that was already shown changes nothing. */
export function deskEvent(e: DeskEvent) {
  const old = state.desk, desk = applyDesk(old, e); if (desk === old) return;
  set((s) => ({ desk, panels: s.panels.filter((p) => !viewId(p.name) || desk.views.some((v) => v.id === viewId(p.name))), full: s.full && viewId(s.full) && !desk.views.some((v) => v.id === viewId(s.full!)) ? null : s.full }));
  if (e.t === "all") { for (const v of desk.views) if (!state.panels.some((p) => p.name === `view:${v.id}`)) { set({ ws: v.ask.mode ?? null }); openPanel(`view:${v.id}`); } }
  else if (e.t === "view") { set((s) => { const l = { ...s.large }; delete l[e.view.id]; return { large: l, ws: e.view.ask.mode ?? null }; }); openPanel(`view:${e.view.id}`); }
  else if (e.t === "act") {
    const n = `view:${e.view}` as const, large = (id?: string) => set((s) => { const l = { ...s.large }; if (id) l[e.view] = id; else delete l[e.view]; return { large: l }; });
    if (e.do === "close") { left(); return; } if (e.do === "minimise") { minimise(n); return; }
    openPanel(n); if (e.do === "restore") { large(); set({ full: null }); } else if (e.do === "expand") { if (e.section) large(e.section); else set({ full: n }); } else if (e.do === "full" || e.do === "present") { if (e.section) large(e.section); set({ full: n }); }
  }
}

/** Pointers change up to 60 times a second, so they bypass React. */
export const live: { pointers: PointerState[]; hands: import("../core/hand").RawHand[]; aspect: number; micLevel: () => number; /** When the voice began its latest word. */ word: number; latencyMs: number; at: number; calm: boolean; unused: boolean; /** Measured by the core: pictures a second, and how much it draws. */ fps: number; tier: number; /** When each service was last asked, and how it went. */ service: Partial<Record<Service, { busy: number; at: number; state: "ok" | "denied" | "failed" }>>; /** Milliseconds from the latest request to the first spoken words. */ firstWords: number | null } = { fps: 0, tier: 0, service: {}, firstWords: null, calm: false, unused: false, pointers: [], hands: [], aspect: 16 / 9, micLevel: () => 0, word: 0, latencyMs: 0, at: 0 };
