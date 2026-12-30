// What the assistant can ask a phone to do. The Android app answers all of it; a web page can answer very little, and says so.
import type { Stats } from "../main/telemetry";
export type SettingsPage = "all" | "wifi" | "bluetooth" | "sound" | "display" | "battery" | "location" | "airplane" | "data" | "storage" | "security" | "apps" | "date" | "language";
export type PhoneVolume = { level: number; muted: boolean; steps: number };
export type PhoneBrightness = { level: number; auto: boolean; allowed: boolean };
export interface Device {
  kind: "android" | "web";
  stats(): Promise<Stats>;
  /** Resolves false when the page was not opened, for example because the browser blocked it. */
  openUrl(url: string): Promise<boolean>;
  native?: {
    getVolume(): Promise<PhoneVolume>; setVolume(level: number): Promise<void>; setMuted(m: boolean): Promise<void>;
    getBrightness(): Promise<PhoneBrightness>; setBrightness(level: number): Promise<void>; askBrightness(): Promise<void>;
    getTorch(): Promise<{ available: boolean; on: boolean }>; setTorch(on: boolean): Promise<void>;
    apps(): Promise<{ id: string; name: string }[]>;
    /** Resolves true once another app has really taken over the screen. */
    launch(id: string): Promise<boolean>;
    playing(): Promise<boolean>; media(action: string): Promise<void>;
    timer(seconds: number): Promise<void>; alarm(hour: number, minute: number): Promise<void>; settings(page: SettingsPage): Promise<void>;
  };
}
