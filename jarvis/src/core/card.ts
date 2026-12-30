/** Where the approval card's buttons sit while the interface is hidden, as fractions of the screen. The overlay draws them here and the gesture code tests against the same numbers. */
export const CARD = { x0: 0.34, y0: 0.66, x1: 0.66, y1: 0.9 };
export const APPROVE = { x0: 0.35, y0: 0.8, x1: 0.495, y1: 0.885 };
export const REJECT = { x0: 0.505, y0: 0.8, x1: 0.65, y1: 0.885 };
export const inside = (p: { x: number; y: number }, r: { x0: number; y0: number; x1: number; y1: number }, pad = 0.015) => p.x > r.x0 - pad && p.x < r.x1 + pad && p.y > r.y0 - pad && p.y < r.y1 + pad;
/** How long a high-risk approval must be held. */
export const HOLD_MS = 1200;
