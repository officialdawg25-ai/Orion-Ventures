// Hand geometry: turns 21 MediaPipe landmarks into scale-free features and a pose label.
// Everything here is pure and frame-by-frame. Temporal decisions live in gestures.ts.

export type Pt = { x: number; y: number; z: number };
export type Pose = "palm" | "fist" | "point" | "two" | "three" | "pinch" | "thumb_up" | "thumb_down" | "none";
export type Side = "Left" | "Right";

export type RawHand = {
  side: Side;
  /** Handedness score from the model. It is the only per-hand confidence MediaPipe exposes. */
  score: number;
  /** Image landmarks, 0..1, already mirrored so that moving right moves right on screen. */
  image: Pt[];
  /** World landmarks in metres, origin at the hand centre. */
  world: Pt[];
};

export type HandFeatures = {
  side: Side;
  score: number;
  pose: Pose;
  /** 0..1: how clearly the geometry matches the pose. */
  poseConfidence: number;
  /** Thumb-tip to index-tip distance divided by palm length. */
  pinchRatio: number;
  pinchEligible: boolean;
  extended: [boolean, boolean, boolean, boolean, boolean];
  /** Rotation of the hand in the image plane, degrees, 0 = fingers up, positive = clockwise. */
  rollDeg: number;
  /** Direction of the index finger in the image plane (unit vector). */
  pointing: { x: number; y: number };
  /** Estimated distance from the camera in metres, assuming a 60° lens and an average palm. */
  distanceM: number;
  indexTip: { x: number; y: number };
  /** Index knuckle: barely moves while pinching, so it is the stable anchor. */
  knuckle: { x: number; y: number };
  palm: { x: number; y: number };
};

const sub = (a: Pt, b: Pt) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Angle at b, in degrees: 180 is straight. */
export function angle(a: Pt, b: Pt, c: Pt): number {
  const u = sub(a, b), v = sub(c, b);
  const m = Math.hypot(u.x, u.y, u.z) * Math.hypot(v.x, v.y, v.z);
  if (!m) return 180;
  return (Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y + u.z * v.z) / m))) * 180) / Math.PI;
}

/** 0 = fully curled, 1 = fully straight. */
function fingerStraightness(w: Pt[], mcp: number): number {
  const pip = angle(w[mcp], w[mcp + 1], w[mcp + 2]);
  const reach = dist(w[mcp + 3], w[0]) / Math.max(1e-6, dist(w[mcp + 1], w[0]));
  return clamp01((pip - 95) / 65) * 0.5 + clamp01((reach - 0.85) / 0.35) * 0.5;
}

const MEAN_PALM_M = 0.09; // wrist to middle knuckle, adult average

export function features(h: RawHand, aspect: number): HandFeatures {
  const w = h.world, im = h.image;
  const palmLen = Math.max(1e-6, dist(w[0], w[9]));
  const s = [5, 9, 13, 17].map((m) => fingerStraightness(w, m));
  // The thumb is open when its tip is well away from the base of the index and middle fingers.
  const thumbOut = Math.min(dist(w[4], w[5]), dist(w[4], w[9])) / palmLen, thumbOpen = clamp01((thumbOut - 0.45) / 0.35);
  const ext = [thumbOpen > 0.5, s[0] > 0.55, s[1] > 0.55, s[2] > 0.55, s[3] > 0.55] as HandFeatures["extended"];

  const pinchRatio = dist(w[4], w[8]) / palmLen;
  // In a fist the thumb also rests near the index tip. A pinch keeps the index tip away from the palm.
  const indexReach = dist(w[8], w[0]) / Math.max(1e-6, dist(w[5], w[0]));
  const others = Math.max(s[1], s[2], s[3]);
  // With a flat hand seen from its edge, the thumb lies along the index finger: near its middle joint, not its tip.
  const pinchEligible = (indexReach > 1.12 || others > 0.55) && (pinchRatio > 0.4 || dist(w[4], w[8]) < dist(w[4], w[6]));

  const ax = (im[9].x - im[0].x) * aspect, ay = im[9].y - im[0].y;
  const rollDeg = (Math.atan2(ax, -ay) * 180) / Math.PI;
  const px = (im[8].x - im[5].x) * aspect, py = im[8].y - im[5].y;
  const pm = Math.hypot(px, py) || 1;

  // Size in the image: the longer of palm length and palm width, to survive foreshortening.
  const len = Math.hypot(ax, ay);
  const wid = Math.hypot((im[5].x - im[17].x) * aspect, im[5].y - im[17].y) * 1.25;
  const frac = Math.max(len, wid, 1e-4); // fraction of image height
  const distanceM = MEAN_PALM_M / (frac * 2 * Math.tan((60 / 2) * (Math.PI / 180)) / aspect);

  let pose: Pose = "none", conf = 0;
  const [i, m, r, p] = s;
  const up = (v: number) => clamp01((v - 0.4) / 0.4), down = (v: number) => clamp01((0.7 - v) / 0.4);
  const cand: [Pose, number][] = [
    ["palm", Math.min(up(i), up(m), up(r), up(p), clamp01(thumbOpen + 0.55))],
    ["point", Math.min(up(i), down(m), down(r), down(p))],
    ["two", Math.min(up(i), up(m), down(r), down(p))],
    ["three", Math.min(up(i), up(m), up(r), down(p))],
  ];
  const curled = Math.min(down(i), down(m), down(r), down(p));
  if (curled > 0.35 && thumbOut > 0.52) {
    // Thumb direction in the image decides up or down; sideways is not a gesture.
    const tx = (im[4].x - im[2].x) * aspect, ty = im[4].y - im[2].y, tm = Math.hypot(tx, ty) || 1;
    if (-ty / tm > 0.75) cand.push(["thumb_up", Math.min(curled, clamp01((thumbOut - 0.42) / 0.15))]);
    else if (ty / tm > 0.75) cand.push(["thumb_down", Math.min(curled, clamp01((thumbOut - 0.42) / 0.15))]);
  } else cand.push(["fist", curled]);
  for (const [k, v] of cand) if (v > conf) { pose = k; conf = v; }
  if (pinchEligible && pinchRatio < 0.28) { pose = "pinch"; conf = clamp01((0.42 - pinchRatio) / 0.25); }
  if (conf < 0.3) { pose = "none"; }

  return {
    side: h.side, score: h.score, pose, poseConfidence: conf, pinchRatio, pinchEligible, extended: ext, rollDeg,
    pointing: { x: px / pm, y: py / pm }, distanceM,
    indexTip: { x: im[8].x, y: im[8].y }, knuckle: { x: im[5].x, y: im[5].y },
    palm: { x: (im[0].x + im[5].x + im[17].x) / 3, y: (im[0].y + im[5].y + im[17].y) / 3 },
  };
}
