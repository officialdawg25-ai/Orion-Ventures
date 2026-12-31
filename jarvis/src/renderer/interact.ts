// Gesture events -> interface and desktop. Every visible effect here is caused by a real event.
import { GestureEngine, type GestureEvent } from "../core/gestures";
import type { RawHand, Side } from "../core/hand";
import type { Region } from "../core/filter";
import type { Pointer } from "../core/ipc";
import { compact, narrow, phone } from "./device";
import { APPROVE, HOLD_MS, inside, REJECT } from "../core/card";
import { closePanel, get, here, live, openPanel, rest, patchPanel, pending, set, top, type Item, type Menu, type PanelName, type PanelState, type WindowName } from "./store";

const INTERACTIVE = "button:not(:disabled),input,select,textarea,a,summary,[role=button],[data-slider]";
type Hold = { from: number };
type Grab = { kind: "panel"; name: WindowName; dx: number; dy: number } | { kind: "slider"; el: HTMLInputElement } | { kind: "item"; item: Item; started: boolean } | { kind: "menu" } | { kind: "empty" } | { kind: "press" } | { kind: "hold" };

/** The menu runs around the pinch like the one in the reference recording. */
export const RADIAL = { rx: 205, ry: 138, dead: 62 };
if (typeof window !== "undefined" && narrow()) Object.assign(RADIAL, { rx: 118, ry: 150, dead: 50 });
export const MENU: PanelName[] = (["system", "apps", "windows", "files", "projects", "controls", "conversation", "activity", "tracking", "clock"] as PanelName[]).filter((n) => !phone || phone.panels.includes(n));
export const slot = (i: number) => { const a = (i / MENU.length) * Math.PI * 2 - Math.PI / 2; return { x: Math.cos(a) * RADIAL.rx, y: Math.sin(a) * RADIAL.ry }; };
export function hotSlot(dx: number, dy: number) { if (Math.hypot(dx, dy) < RADIAL.dead) return -1; let best = -1, d = 1e9; MENU.forEach((_, i) => { const s = slot(i), k = Math.hypot(dx - s.x, dy - s.y); if (k < d) { d = k; best = i; } }); return d < 95 ? best : -1; }

export class Interaction {
  engine = new GestureEngine();
  private grabs: Partial<Record<Side, Grab>> = {}; private hold: Partial<Record<Side, Hold>> = {}; private resize: { name: WindowName; d: number; scale: number } | null = null;
  private vol = 0; private volBusy = false; private lastDown: { t: number; x: number; y: number } | null = null; private freeze: { x: number; y: number } | null = null; private pilot: Side | null = null; private wheel = { x: 0, y: 0 };
  onSample: ((p: { x: number; y: number }) => void) | null = null;
  constructor(private d: { pointer: (p: Pointer) => void; clear: () => void; holo: () => void; size: () => { w: number; h: number } }) {}

  /** In the holo desk the camera picture fills the screen, so the cursor sits on the real fingertip. Elsewhere the calibrated reach is used. */
  region(): Region {
    const s = get(); if (s.view !== "holo" || s.hidden) return s.settings?.region ?? this.engine.region;
    const { w, h } = this.d.size(), k = (w / h) / live.aspect, vx = k < 1 ? k : 1, vy = k > 1 ? 1 / k : 1;
    const r = { x0: 0.5 - vx / 2, x1: 0.5 + vx / 2, y0: 0.5 - vy / 2, y1: 0.5 + vy / 2 }, m = 0.035;
    return { x0: r.x0 + m, x1: r.x1 - m, y0: r.y0 + m, y1: r.y1 - m * 2.2 };
  }
  approvalAppeared() { this.engine.discardPinches(); this.hold = {}; set({ approveHold: 0 }); }

  frame(raw: RawHand[], aspect: number, t: number) {
    const s = get(); if (s.settings) this.engine.cfg = s.settings.gestures as typeof this.engine.cfg; live.aspect = aspect; this.engine.region = this.region();
    const ev = this.engine.frame(raw, aspect, t); live.pointers = this.engine.pointers(); live.hands = raw;
    if (this.onSample) { for (const p of this.engine.tips()) this.onSample(p); return; }
    for (const e of ev) this.event(e, t);
    this.track(t);
    const hs = live.pointers.map((p) => ({ side: p.side, pose: p.pose })); if (hs.length !== s.hands.length || hs.some((h, i) => h.side !== s.hands[i].side || h.pose !== s.hands[i].pose)) set({ hands: hs });
    if (s.engaged !== this.engine.engaged) set({ engaged: this.engine.engaged });
  }
  lostAll() { for (const k of ["Left", "Right"] as Side[]) this.cancel(k); this.engine.setEngaged(false); live.pointers = []; live.hands = []; set({ hands: [], engaged: false }); }

  // ---- shared -----------------------------------------------------------------------------------------------
  private event(e: GestureEvent, t: number) {
    const s = get();
    if (e.type === "gesture") { this.gesture(e.action, e.name); return; }
    if (e.type === "engaged") { this.pilot = e.side; if (!s.hidden && s.view === "hud" && !s.settingsOpen && !s.onboarding) this.d.holo(); return; }
    if (e.type === "paused") { for (const k of ["Left", "Right"] as Side[]) this.cancel(k); return; }
    if (e.type === "adjust") { this.volume(e.delta); return; }
    if (s.hidden) { this.desktop(e, t); return; }
    const { w, h } = this.d.size();
    switch (e.type) {
      case "down": this.down(e.side, e.x * w, e.y * h, t); break;
      case "grab": this.grab(e.side, e.x * w, e.y * h); break;
      case "up": this.up(e.side, e.x * w, e.y * h); break;
      case "click": this.click(e.x * w, e.y * h); break;
      case "double": if (pending(s)?.risk !== 2) this.click(e.x * w, e.y * h); break;
      case "cancel": this.cancel(e.side); break;
      case "scroll": this.scroll(e.x * w, e.y * h, e.dx * w, e.dy * h); break;
    }
  }
  private gesture(action: string, name: string) {
    const s = get(), p = pending(s);
    if (action === "approve" || (action === "confirm" && p?.risk === 2)) { if (p) void window.jarvis.approve("pinch"); }
    else if (action === "reject") { if (p) void window.jarvis.reject(); }
    else if (action === "volume" && name !== "three_adjust") this.volume(name === "three_swipe_left" ? -0.05 : 0.05);
    else if (action === "window_next" || action === "window_prev") {
      if (s.hidden) { if (s.desktop) void window.jarvis.run("keys.press", { key: "next_window" }, "gesture"); }
      else if (s.view === "holo" && here(s).some((x) => !x.min)) { const l = here(s).filter((x) => !x.min).sort((a, b) => a.x - b.x), i = l.findIndex((x) => x.name === s.focus), n = l[(i + (action === "window_next" ? 1 : -1) + l.length) % l.length]; patchPanel(n.name, { z: top() }); set({ focus: n.name }); }
    } else if (action === "menu" && !s.hidden && s.view === "holo") this.d.clear();
  }
  /** Hand movement arrives in small steps. They are added up and sent one at a time, so the volume follows without a queue. */
  private volume(d: number) { this.vol += d * 100; if (this.volBusy || Math.abs(this.vol) < 4) return; const delta = Math.round(this.vol); this.vol = 0; this.volBusy = true; void window.jarvis.run("volume.change", { delta }, "gesture").finally(() => { this.volBusy = false; }); }

  // ---- inside the interface ------------------------------------------------------------------------------------
  /** Fingers are less exact than a mouse, so a near miss finds the closest control within 26 px. */
  target(x: number, y: number): HTMLElement | null {
    const at = (a: number, b: number) => document.elementFromPoint(a, b) as HTMLElement | null, direct = at(x, y), hit = direct?.closest<HTMLElement>(INTERACTIVE); if (hit) return hit;
    for (const r of [13, 26]) for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, n = at(x + Math.cos(a) * r, y + Math.sin(a) * r)?.closest<HTMLElement>(INTERACTIVE); if (n) return n; }
    return direct;
  }
  private down(side: Side, x: number, y: number, t: number) {
    const el = this.target(x, y), p = pending(get());
    if (el?.closest("[data-approve]") && p?.risk === 3) { this.grabs[side] = { kind: "hold" }; this.hold[side] = { from: t }; return; }
    const sl = el?.closest<HTMLInputElement>("input[type=range]"); if (sl) { this.grabs[side] = { kind: "slider", el: sl }; return; }
    const it = el?.closest<HTMLElement>("[data-item]"); if (it) { this.grabs[side] = { kind: "item", item: JSON.parse(it.dataset.item!), started: false }; return; }
    const pn = el?.closest<HTMLElement>("[data-panel]");
    if (pn) { const s = get().panels.find((q) => q.name === pn.dataset.panel); if (s && get().full === s.name) { this.grabs[side] = { kind: "press" }; return; } if (s?.pin) { this.grabs[side] = { kind: "press" }; return; } if (s) { const r = pn.getBoundingClientRect(); this.grabs[side] = { kind: "panel", name: s.name, dx: r.left + r.width / 2 - x, dy: r.top + r.height / 2 - y }; patchPanel(s.name, { z: top() }); set({ focus: s.name }); this.pair(); return; } }
    this.grabs[side] = el?.closest(INTERACTIVE) || get().view !== "holo" || el?.closest("[data-solid]") ? { kind: "press" } : { kind: "empty" };
  }
  /** Both hands on one panel: spreading them enlarges it. */
  private pair() {
    const a = this.grabs.Left, b = this.grabs.Right, [l, r] = [live.pointers.find((p) => p.side === "Left"), live.pointers.find((p) => p.side === "Right")];
    this.resize = a?.kind === "panel" && b?.kind === "panel" && a.name === b.name && l && r ? { name: a.name, d: this.gap(l, r), scale: get().panels.find((p) => p.name === a.name)?.scale ?? 1 } : null;
  }
  private gap(l: { x: number; y: number }, r: { x: number; y: number }) { const { w, h } = this.d.size(); return Math.max(40, Math.hypot((l.x - r.x) * w, (l.y - r.y) * h)); }
  private grab(side: Side, x: number, y: number) {
    const g = this.grabs[side]; if (!g) return;
    if (g.kind === "panel") patchPanel(g.name, { grabbed: true, moved: true, ...(compact() ? { free: true } : {}) });
    else if (g.kind === "item") { g.started = true; set({ drag: { item: g.item, side } }); }
    else if (g.kind === "empty") { this.grabs[side] = { kind: "menu" }; const { w, h } = this.d.size(), ox = RADIAL.rx + 60, oy = RADIAL.ry + 30; set((s) => ({ menus: { ...s.menus, [side]: { x: Math.max(ox, Math.min(w - ox, x)), y: Math.max(oy, Math.min(h - oy, y)), hot: -1, from: { x, y } } } })); }
  }
  private track(t: number) {
    const s = get(), { w, h } = this.d.size();
    if (this.resize) { const [l, r] = [live.pointers.find((p) => p.side === "Left"), live.pointers.find((p) => p.side === "Right")]; if (l && r) patchPanel(this.resize.name, { scale: Math.max(0.6, Math.min(2.2, (this.resize.scale * this.gap(l, r)) / this.resize.d)), x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 }); }
    let progress = 0;
    for (const p of live.pointers) {
      const g = this.grabs[p.side], x = p.x * w, y = p.y * h; if (!g) continue;
      if (g.kind === "panel" && p.dragging && !this.resize) patchPanel(g.name, { x: clamp((x + g.dx) / w), y: clamp((y + g.dy) / h) });
      if (g.kind === "slider") { const r = g.el.getBoundingClientRect(), mn = Number(g.el.min || 0), mx = Number(g.el.max || 100); setInput(g.el, String(Math.round(mn + clamp((x - r.left) / r.width) * (mx - mn)))); }
      if (g.kind === "menu") { const m = s.menus[p.side]; if (m) { const hot = this.chosen(m, x, y); if (hot !== m.hot) set((q) => ({ menus: { ...q.menus, [p.side]: { ...m, hot } } })); } }
      if (g.kind === "hold") {
        const card = s.hidden ? inside(p, APPROVE) : !!this.target(x, y)?.closest("[data-approve]"), k = this.hold[p.side];
        if (!card || pending(s)?.risk !== 3) { delete this.hold[p.side]; this.grabs[p.side] = { kind: "press" }; }
        else if (k) { progress = Math.min(1, (t - k.from) / HOLD_MS); if (progress >= 1) { delete this.hold[p.side]; this.grabs[p.side] = { kind: "press" }; progress = 0; void window.jarvis.approve("hold"); } }
      }
    }
    if (progress !== s.approveHold) set({ approveHold: progress });
  }
  private up(side: Side, x: number, y: number) {
    const g = this.grabs[side]; delete this.grabs[side]; delete this.hold[side]; if (!g) return;
    if (g.kind === "panel") { const held = get().panels.find((q) => q.name === g.name)?.grabbed; patchPanel(g.name, { grabbed: false }); this.resize = null; if (held) rest(g.name); const o = this.grabs[side === "Left" ? "Right" : "Left"]; if (o?.kind === "panel" && o.name === g.name) this.regrab(side === "Left" ? "Right" : "Left", o.name); }
    if (g.kind === "slider") g.el.dispatchEvent(new Event("change", { bubbles: true }));
    if (g.kind === "item" && g.started) { const z = document.elementsFromPoint(x, y).map((e) => e.closest<HTMLElement>("[data-drop]")).find(Boolean); set({ drag: null }); if (z) z.dispatchEvent(new CustomEvent("jarvis-drop", { detail: g.item })); }
    if (g.kind === "menu") { const m = get().menus[side]; const hot = m ? this.chosen(m, x, y) : -1; this.closeMenu(side); if (m && hot >= 0) { const { w, h } = this.d.size(); openPanel(MENU[hot], { x: clamp(x / w, 0.14, 0.86), y: clamp(y / h, 0.22, 0.78) }); } }
  }
  /** Near an edge the menu opens beside the hand, so nothing counts as chosen until the hand has moved. */
  private chosen(m: Menu, x: number, y: number) { return Math.hypot(x - m.from.x, y - m.from.y) < 36 ? -1 : hotSlot(x - m.x, y - m.y); }
  private regrab(side: Side, name: WindowName) { const p = live.pointers.find((q) => q.side === side), s = get().panels.find((q) => q.name === name), { w, h } = this.d.size(); if (p && s) this.grabs[side] = { kind: "panel", name, dx: (s.x - p.x) * w, dy: (s.y - p.y) * h }; }
  private closeMenu(side: Side) { set((s) => { const m = { ...s.menus }; delete m[side]; return { menus: m }; }); }
  private cancel(side: Side) {
    const g = this.grabs[side]; delete this.grabs[side]; delete this.hold[side]; this.resize = null; if (get().approveHold) set({ approveHold: 0 });
    if (g?.kind === "panel") patchPanel(g.name, { grabbed: false }); if (g?.kind === "item") set({ drag: null }); if (g?.kind === "menu") this.closeMenu(side);
    if (get().hidden && this.pilot === side) { this.freeze = null; this.d.pointer({ k: "up" }); }
  }
  private click(x: number, y: number) {
    const el: Element | null = this.target(x, y); if (!el) return; const a = el.closest<HTMLElement>("[data-approve]");
    if (a) { void window.jarvis.approve("pinch"); return; }
    if (el instanceof HTMLInputElement && el.type === "range") return;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.focus();
    if (el instanceof HTMLElement) el.click(); else el.dispatchEvent(new MouseEvent("click", { bubbles: true })); ripple(x, y);
  }
  private scroll(x: number, y: number, dx: number, dy: number) {
    let el = document.elementFromPoint(x, y) as HTMLElement | null;
    while (el && !(el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    el?.scrollBy({ left: -dx * 2.4, top: -dy * 2.4 });
  }

  // ---- the real desktop -------------------------------------------------------------------------------------------
  private desktop(e: GestureEvent, t: number) {
    const s = get(), p = pending(s);
    if (e.type === "found" || e.type === "lost" || e.type === "hold" || !("x" in e)) return;
    if (p) {
      if (e.type === "down" && p.risk === 3 && inside(e, APPROVE)) { this.grabs[e.side] = { kind: "hold" }; this.hold[e.side] = { from: t }; }
      else if (e.type === "up" || e.type === "cancel") this.cancel(e.side);
      else if (e.type === "click") { if (inside(e, APPROVE)) void window.jarvis.approve("pinch"); else if (inside(e, REJECT)) void window.jarvis.reject(); }
      return;
    }
    if (!s.desktop) return;
    const only = this.engine.cfg.dominant; if (only !== "Either") { if (e.side !== only) return; this.pilot = only; }
    if (this.pilot !== e.side && e.type === "down" && !this.freeze) this.pilot = e.side;
    if (this.pilot !== e.side) return;
    if (e.type === "down") {
      // Windows needs both presses of a double-click within 4 px, which no hand can do in the air.
      const again = this.lastDown && t - this.lastDown.t < 520 && Math.hypot(e.x - this.lastDown.x, e.y - this.lastDown.y) < 0.05, at = again ? this.lastDown! : e;
      this.freeze = { x: at.x, y: at.y }; this.lastDown = { t, x: at.x, y: at.y }; this.d.pointer({ k: "move", ...this.freeze }); this.d.pointer({ k: "down" });
    } else if (e.type === "grab") this.freeze = null;
    else if (e.type === "up" || e.type === "cancel") { this.freeze = null; this.d.pointer({ k: "up" }); }
    else if (e.type === "scroll") { this.wheel.x -= e.dx * 2400; this.wheel.y += e.dy * 2400; const y = Math.trunc(this.wheel.y / 30) * 30, x = Math.trunc(this.wheel.x / 30) * 30; if (x || y) { this.wheel.x -= x; this.wheel.y -= y; this.d.pointer({ k: "wheel", dx: x, dy: y }); } }
  }
  /** The hand that moves the desktop pointer: the chosen one, or whichever acted last. */
  lead() {
    const c = this.engine.cfg.dominant, ps = live.pointers; const want = c === "Either" ? this.pilot : c;
    const p = ps.find((q) => q.side === want) ?? (c === "Either" ? ps[0] : undefined); if (p && c !== "Either") this.pilot = c; else if (p && !this.pilot) this.pilot = p.side; return p ?? null;
  }
  moveDesktop() { const s = get(); if (!s.hidden || !s.desktop || !this.engine.engaged || this.freeze || pending(s)) return; const p = this.lead(); if (p && p.pose !== "fist" && p.pose !== "two" && p.pose !== "three") this.d.pointer({ k: "move", x: p.x, y: p.y }); }
}
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
export function setInput(el: HTMLInputElement, v: string) { if (el.value === v) return; setter.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); }
function ripple(x: number, y: number) { const d = document.createElement("i"); d.className = "tap"; d.style.left = `${x}px`; d.style.top = `${y}px`; document.getElementById("cursors")?.append(d); setTimeout(() => d.remove(), 450); }
export type { PanelState };
export { closePanel };
