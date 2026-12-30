import { expect, it } from "vitest"; import { plan } from "../../src/core/care";
const ok = { heat: 0, saver: false, battery: 80, charging: false };
it("does everything on a healthy phone in use", () => expect(plan(ok, 1000, 5)).toEqual({ maxFps: 60, cameraOff: null, awake: true, calm: false }));
it("does less in battery saver, or on a low battery that isn't charging", () => { expect(plan({ ...ok, saver: true }, 0, 5).maxFps).toBe(12); expect(plan({ ...ok, battery: 10 }, 0, 5).maxFps).toBe(12); expect(plan({ ...ok, battery: 10, charging: true }, 0, 5).maxFps).toBe(60); });
it("slows down when warm, stops the camera when hot", () => { expect(plan({ ...ok, heat: 2 }, 0, 5)).toMatchObject({ maxFps: 8, cameraOff: null }); for (const heat of [3, 4, 5, 6]) expect(plan({ ...ok, heat }, 0, 5)).toMatchObject({ cameraOff: "hot", awake: false }); });
it("rests after the chosen time, or never", () => { expect(plan(ok, 5 * 60000, 5)).toMatchObject({ cameraOff: "unused", awake: false }); expect(plan(ok, 1e9, 0).cameraOff).toBeNull(); expect(plan(null, 0, 5).awake).toBe(true); });
