// Looks after the phone it runs on: heat, battery and a screen that is left on for nobody.
/** What the phone reports. `heat` is Android's own scale: 0 none, 1 light, 2 moderate, 3 severe, 4 to 6 critical and up. */
export type Condition = { heat: number; saver: boolean; battery: number | null; charging: boolean };
export type Plan = { maxFps: number; cameraOff: "hot" | "unused" | null; awake: boolean; calm: boolean };
export function plan(c: Condition | null, idleMs: number, restMin: number): Plan {
  const hot = c?.heat ?? 0, weak = !!c && !c.charging && c.battery !== null && c.battery <= 15, save = !!c?.saver || weak, rest = restMin > 0 && idleMs >= restMin * 60000;
  return { maxFps: hot >= 2 ? 8 : save ? 12 : 60, cameraOff: hot >= 3 ? "hot" : rest ? "unused" : null, awake: !rest && hot < 3, calm: hot >= 2 || save };
}
