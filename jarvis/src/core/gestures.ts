// Temporal gesture recognition for one hand, and the engine that combines both hands.
// Nothing here fires from a single frame: poses need a dwell, pinches need consecutive frames,
// and losing the hand never counts as a click.
import { features, type HandFeatures, type Pose, type RawHand, type Side } from "./hand";
import { DEFAULT_REGION, mapRegion, OneEuro, type Region } from "./filter";

export type GestureName = "palm_hold" | "fist_hold" | "pinch" | "double_pinch" | "two_scroll" | "three_adjust" | "three_swipe_left" | "three_swipe_right" | "thumb_up_hold" | "thumb_down_hold";
export type GestureAction = "engage" | "pause" | "select" | "confirm" | "scroll" | "volume" | "window_prev" | "window_next" | "approve" | "reject" | "menu" | "none";
export const GESTURES: GestureName[] = ["palm_hold", "fist_hold", "pinch", "double_pinch", "two_scroll", "three_adjust", "three_swipe_left", "three_swipe_right", "thumb_up_hold", "thumb_down_hold"];
export const ACTIONS: GestureAction[] = ["engage", "pause", "select", "confirm", "scroll", "volume", "window_prev", "window_next", "approve", "reject", "menu", "none"];

export type GestureConfig = {
  minScore: number;          // handedness score below this is ignored
  minPose: number;           // pose confidence below this is ignored
  pinchOn: number; pinchOff: number; // hysteresis on pinchRatio
  dwellMs: number;           // a pose must be stable this long to be reported
  palmHoldMs: number; fistHoldMs: number; thumbHoldMs: number;
  tapMaxMs: number;          // shorter than this and still = click
  dragStart: number;         // movement (screen fraction) that turns a pinch into a drag
  doubleMs: number;          // two taps within this = double pinch
  lostGraceMs: number;       // tracking gaps shorter than this keep a grab alive
  cooldownMs: number;        // between discrete gestures (swipes, holds)
  smoothing: number;         // 0 = raw, 1 = very smooth
  scrollGain: number;
  minDistanceM: number; maxDistanceM: number; // hands outside this range are ignored
  dominant: Side | "Either"; // which hand moves the desktop pointer
  requireEngage: boolean;    // an open palm must start interaction
  map: Record<GestureName, GestureAction>;
};
export const DEFAULT_GESTURES: GestureConfig = {
  minScore: 0.6, minPose: 0.35, pinchOn: 0.28, pinchOff: 0.42, dwellMs: 90, palmHoldMs: 450, fistHoldMs: 700, thumbHoldMs: 700,
  tapMaxMs: 350, dragStart: 0.025, doubleMs: 480, lostGraceMs: 280, cooldownMs: 700, smoothing: 0.5, scrollGain: 1,
  minDistanceM: 0.15, maxDistanceM: 2.5, dominant: "Either", requireEngage: true,
  map: {
    palm_hold: "engage", fist_hold: "pause", pinch: "select", double_pinch: "confirm", two_scroll: "scroll", three_adjust: "volume",
    three_swipe_left: "window_prev", three_swipe_right: "window_next", thumb_up_hold: "none", thumb_down_hold: "none",
  },
};

export type PointerState = {
  side: Side; x: number; y: number; visible: boolean; pinching: boolean; dragging: boolean; pinchAmount: number;
  pose: Pose; poseConfidence: number; rollDeg: number; distanceM: number; score: number;
};
export type GestureEvent =
  | { type: "down" | "up" | "cancel" | "click" | "double" | "grab"; side: Side; x: number; y: number }
  | { type: "scroll"; side: Side; x: number; y: number; dx: number; dy: number }
  | { type: "adjust"; side: Side; delta: number }
  | { type: "gesture"; side: Side; name: GestureName; action: GestureAction }
  | { type: "engaged" | "paused"; side: Side }
  | { type: "hold"; side: Side; name: GestureName; progress: number }
  | { type: "found" | "lost"; side: Side };

class HandTrack {
  oddSince = 0; // since when the model has disagreed about which hand this is
  f: HandFeatures | null = null;
  seen = 0; present = false; firstSeen = 0;
  stable: Pose = "none"; private cand: Pose = "none"; private candAt = 0; private candFrames = 0;
  stableAt = 0; fired = new Set<string>(); lastDiscrete = -1e9;
  pinching = false; private onFrames = 0; private offFrames = 0;
  pinchAt = 0; pinchFrom = { x: 0, y: 0 }; dragging = false; lastTapAt = -1e9; lastTapPos = { x: 0, y: 0 };
  /** A pinch that began while paused, or before a card appeared, must not act. */
  ignorePinch = false;
  fx: OneEuro; fy: OneEuro; pos = { x: 0.5, y: 0.5 };
  private offset = { x: 0, y: 0 }; private open = { x: 0, y: 0 }; private openAt = -1e9; private locked = 0; private blendFrom = -1e9; axisAt = 0;
  anchor: { x: number; y: number } | null = null; swipeFrom: { x: number; y: number; t: number } | null = null; axis: "x" | "y" | null = null;

  constructor(public side: Side, private cfg: () => GestureConfig) { this.fx = new OneEuro(); this.fy = new OneEuro(); }

  /** Pointer source: the fingertip, until a pinch starts to close; then the knuckle plus a frozen offset.
   *  The fingertip dives toward the thumb in a pinch, which would otherwise drag the cursor off its target. */
  rawPoint(f: HandFeatures, t: number) {
    const closing = f.pinchEligible && f.pinchRatio < this.cfg().pinchOff * 2;
    const now = { x: f.indexTip.x - f.knuckle.x, y: f.indexTip.y - f.knuckle.y };
    // A fast pinch can close between two frames, so the offset comes from the last frame in which the fingers were still open.
    if (closing && !this.locked) { this.offset = t - this.openAt < 250 ? this.open : now; this.locked = t; }
    if (!closing) { this.open = now; this.openAt = t; }
    if (closing) return { x: f.knuckle.x + this.offset.x, y: f.knuckle.y + this.offset.y };
    if (this.locked) { this.locked = 0; this.blendFrom = t; }
    const k = Math.min(1, (t - this.blendFrom) / 200); // glide back to the fingertip after release
    return { x: f.indexTip.x * k + (f.knuckle.x + this.offset.x) * (1 - k), y: f.indexTip.y * k + (f.knuckle.y + this.offset.y) * (1 - k) };
  }

  pose(p: Pose, t: number): boolean {
    if (p !== this.cand) { this.cand = p; this.candAt = t; this.candFrames = 0; }
    this.candFrames++;
    if (p !== this.stable && this.candFrames >= 3 && t - this.candAt >= this.cfg().dwellMs) {
      this.stable = p; this.stableAt = this.candAt; this.fired.clear(); this.anchor = null; this.swipeFrom = null; this.axis = null;
      return true;
    }
    return false;
  }

  pinchEdge(f: HandFeatures): "on" | "off" | null {
    const c = this.cfg();
    if (!this.pinching) {
      this.onFrames = f.pinchEligible && f.pinchRatio < c.pinchOn ? this.onFrames + 1 : 0;
      if (this.onFrames >= 2) { this.pinching = true; this.offFrames = 0; return "on"; }
    } else {
      this.offFrames = f.pinchRatio > c.pinchOff ? this.offFrames + 1 : 0;
      if (this.offFrames >= 2) { this.pinching = false; this.onFrames = 0; return "off"; }
    }
    return null;
  }
  reset() { this.fx.reset(); this.fy.reset(); this.pinching = false; this.dragging = false; this.onFrames = this.offFrames = 0; this.stable = "none"; this.cand = "none"; this.locked = 0; this.blendFrom = -1e9; this.openAt = -1e9; this.fired.clear(); this.anchor = null; this.swipeFrom = null; this.axis = null; }
}

export class GestureEngine {
  engaged = false;
  private hands: Record<Side, HandTrack>;
  constructor(public cfg: GestureConfig = DEFAULT_GESTURES, public region: Region = DEFAULT_REGION) {
    this.hands = { Left: new HandTrack("Left", () => this.cfg), Right: new HandTrack("Right", () => this.cfg) };
  }
  /** Switching off also uses up a palm that is already raised: it must be lowered and raised again to start. */
  setEngaged(v: boolean) { this.engaged = v; if (!v) for (const h of Object.values(this.hands)) h.fired.add("palm_hold"); }
  /** Pinches already in progress stop counting. Called when an approval card appears, so an old pinch cannot approve it. */
  discardPinches() { for (const h of Object.values(this.hands)) { if (h.pinching) h.ignorePinch = true; h.lastTapAt = -1e9; } }

  pointers(): PointerState[] {
    return Object.values(this.hands).filter((h) => h.present && h.f).map((h) => ({
      side: h.side, x: h.pos.x, y: h.pos.y, visible: true, pinching: h.pinching && !h.ignorePinch, dragging: h.dragging,
      pinchAmount: Math.max(0, Math.min(1, 1 - (h.f!.pinchRatio - this.cfg.pinchOn) / 0.6)),
      pose: h.stable, poseConfidence: h.f!.poseConfidence, rollDeg: h.f!.rollDeg, distanceM: h.f!.distanceM, score: h.f!.score,
    }));
  }

  /** Unmapped fingertip positions in the camera image, for calibration and drawing. */
  tips() { return Object.values(this.hands).filter((h) => h.present && h.f).map((h) => ({ side: h.side, ...h.f!.indexTip })); }

  frame(raw: RawHand[], aspect: number, t: number): GestureEvent[] {
    const out: GestureEvent[] = [], c = this.cfg;
    const seen: { f: HandFeatures; len: number }[] = [];
    for (const r of [...raw].sort((a, b) => b.score - a.score)) {
      if (r.score < c.minScore || r.image.length < 21 || r.world.length < 21) continue;
      const f = features(r, aspect);
      if (f.distanceM < c.minDistanceM || f.distanceM > c.maxDistanceM) continue;
      const len = Math.hypot((r.image[9].x - r.image[0].x) * aspect, r.image[9].y - r.image[0].y);
      // The model sometimes reports one hand twice. Two real hands cannot be in the same place.
      if (seen.length < 2 && !seen.some((o) => Math.hypot((o.f.palm.x - f.palm.x) * aspect, o.f.palm.y - f.palm.y) < 0.5 * Math.max(o.len, len))) seen.push({ f, len });
    }
    const best = this.assign(seen.map((x) => x.f), aspect, t);
    for (const h of Object.values(this.hands)) this.step(h, best.get(h.side) ?? null, t, out);
    return out;
  }

  /** Left and right labels flicker, most of all for a hand seen from the back or the side. A hand that is where it was a moment ago is the same hand. */
  private assign(l: HandFeatures[], aspect: number, t: number): Map<Side, HandFeatures> {
    const cost = (f: HandFeatures, side: Side) => {
      const h = this.hands[side], wrong = f.side === side ? 0 : 0.3, place = 0.02 * (side === "Left" ? f.palm.x : 1 - f.palm.x);
      if (!h.present || !h.f) return 0.3 + wrong + place;
      const d = Math.hypot((h.f.palm.x - f.palm.x) * aspect, h.f.palm.y - f.palm.y), corrected = !h.pinching && h.oddSince > 0 && t - h.oddSince > 1200;
      return (d < 0.25 && !(wrong && corrected) ? d : 0.4 + wrong) + place;
    };
    const [a, b] = l, m = new Map<Side, HandFeatures>(); if (!a) return m;
    const straight = cost(a, "Left") + (b ? cost(b, "Right") : 0), crossed = cost(a, "Right") + (b ? cost(b, "Left") : 0);
    const put = (f: HandFeatures, side: Side) => { const h = this.hands[side]; h.oddSince = f.side === side ? 0 : h.oddSince || t; m.set(side, { ...f, side }); };
    if (straight < crossed) { put(a, "Left"); if (b) put(b, "Right"); } else { put(a, "Right"); if (b) put(b, "Left"); }
    return m;
  }

  private step(h: HandTrack, f: HandFeatures | null, t: number, out: GestureEvent[]) {
    const c = this.cfg, side = h.side;
    if (!f) {
      if (h.present && t - h.seen > c.lostGraceMs) {
        if (h.pinching && !h.ignorePinch) out.push({ type: "cancel", side, ...h.pos });
        h.present = false; h.f = null; h.ignorePinch = false; h.reset(); out.push({ type: "lost", side });
      }
      return;
    }
    if (!h.present) { h.present = true; h.firstSeen = t; h.reset(); out.push({ type: "found", side }); }
    h.seen = t; h.f = f;
    const mc = 3.2 - 2.6 * c.smoothing; h.fx.minCutoff = h.fy.minCutoff = mc; h.fx.beta = h.fy.beta = 6;
    const m = mapRegion(h.rawPoint(f, t), this.region);
    h.pos = { x: h.fx.next(m.x, t), y: h.fy.next(m.y, t) };

    const p: Pose = f.poseConfidence >= c.minPose ? f.pose : "none";
    h.pose(p, t);
    const edge = h.pinchEdge(f);

    if (edge === "on") {
      h.ignorePinch = !this.engaged && c.requireEngage;
      if (!h.ignorePinch) { h.pinchAt = t; h.pinchFrom = { ...h.pos }; h.dragging = false; out.push({ type: "down", side, ...h.pos }); }
    } else if (edge === "off") {
      if (!h.ignorePinch) this.release(h, t, out);
      h.ignorePinch = false; h.dragging = false;
    } else if (h.pinching && !h.ignorePinch && !h.dragging) {
      if (Math.hypot(h.pos.x - h.pinchFrom.x, h.pos.y - h.pinchFrom.y) > c.dragStart || t - h.pinchAt > c.tapMaxMs) { h.dragging = true; out.push({ type: "grab", side, ...h.pos }); }
    }
    if (h.pinching) return;

    this.hold(h, "palm", "palm_hold", c.palmHoldMs, t, out);
    this.hold(h, "fist", "fist_hold", c.fistHoldMs, t, out);
    this.hold(h, "thumb_up", "thumb_up_hold", c.thumbHoldMs, t, out);
    this.hold(h, "thumb_down", "thumb_down_hold", c.thumbHoldMs, t, out);
    if (!this.engaged && c.requireEngage) return;

    if (h.stable === "two" && p === "two" && c.map.two_scroll === "scroll") {
      if (h.anchor) {
        const dx = h.pos.x - h.anchor.x, dy = h.pos.y - h.anchor.y;
        if (Math.hypot(dx, dy) > 0.004) { out.push({ type: "scroll", side, ...h.pos, dx: dx * c.scrollGain, dy: dy * c.scrollGain }); h.anchor = { ...h.pos }; }
      } else h.anchor = { ...h.pos };
    }
    if (h.stable === "three" && p === "three") {
      // Slow drift must not decide the axis, and a pause ends the current movement so the next one can go the other way.
      if (h.axis ? t - h.axisAt > 450 : h.swipeFrom && t - h.swipeFrom.t > 450) { h.axis = null; h.swipeFrom = null; h.anchor = null; }
      if (!h.swipeFrom) h.swipeFrom = { ...h.pos, t };
      const dx = h.pos.x - h.swipeFrom.x, dy = h.pos.y - h.swipeFrom.y;
      // The first clear movement decides between a swipe and an adjustment, so one never turns into the other.
      if (!h.axis && Math.hypot(dx, dy) > 0.05) { h.axisAt = t; h.axis = Math.abs(dx) > Math.abs(dy) * 1.4 ? "x" : Math.abs(dy) > Math.abs(dx) * 1.4 ? "y" : null; }
      if (h.axis === "x" && Math.abs(dx) > 0.18 && t - h.swipeFrom.t < 900 && t - h.lastDiscrete > c.cooldownMs) {
        this.discrete(h, dx > 0 ? "three_swipe_right" : "three_swipe_left", t, out); h.swipeFrom = null; h.axis = null;
      } else if (h.axis === "x" && t - h.swipeFrom.t >= 900) { h.swipeFrom = null; h.axis = null; }
      else if (h.axis === "y" && c.map.three_adjust !== "none") {
        if (!h.anchor) h.anchor = { ...h.pos };
        const d = h.anchor.y - h.pos.y;
        if (Math.abs(d) >= 0.03) { out.push({ type: "adjust", side, delta: d }); h.anchor = { ...h.pos }; h.axisAt = t; }
      }
    }
  }

  private release(h: HandTrack, t: number, out: GestureEvent[]) {
    const c = this.cfg, side = h.side;
    out.push({ type: "up", side, ...h.pos });
    if (h.dragging) return;
    const isDouble = t - h.lastTapAt < c.doubleMs && Math.hypot(h.pos.x - h.lastTapPos.x, h.pos.y - h.lastTapPos.y) < 0.08;
    // Click where the pinch began: opening the fingers always nudges the hand.
    out.push({ type: isDouble ? "double" : "click", side, ...h.pinchFrom });
    out.push({ type: "gesture", side, name: isDouble ? "double_pinch" : "pinch", action: c.map[isDouble ? "double_pinch" : "pinch"] });
    h.lastTapAt = isDouble ? -1e9 : t; h.lastTapPos = { ...h.pos };
  }

  private hold(h: HandTrack, pose: Pose, name: GestureName, ms: number, t: number, out: GestureEvent[]) {
    if (h.stable !== pose || h.f?.pose !== pose || h.fired.has(name)) return;
    const progress = Math.min(1, (t - h.stableAt) / ms);
    const a = this.cfg.map[name];
    // Engaging while engaged and pausing while paused are not events.
    if (a === "none" || (a === "engage" && this.engaged) || (a === "pause" && !this.engaged)) return;
    if (progress < 1) { out.push({ type: "hold", side: h.side, name, progress }); return; }
    h.fired.add(name);
    if (t - h.lastDiscrete > this.cfg.cooldownMs) this.discrete(h, name, t, out);
  }
  private discrete(h: HandTrack, name: GestureName, t: number, out: GestureEvent[]) {
    const action = this.cfg.map[name];
    if (action === "none") return;
    if (!this.engaged && this.cfg.requireEngage && action !== "engage") return;
    h.lastDiscrete = t;
    out.push({ type: "gesture", side: h.side, name, action });
    if (action === "engage") { this.engaged = true; out.push({ type: "engaged", side: h.side }); }
    if (action === "pause") { this.engaged = false; out.push({ type: "paused", side: h.side }); }
  }
}
