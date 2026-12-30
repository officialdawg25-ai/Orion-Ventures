// The contract between the assistant and the operating system. One implementation per platform.
export type VolumeState = { available: boolean; level: number; muted: boolean };
export type BrightnessState = { available: boolean; level: number };
export type WindowInfo = { id: string; title: string; app: string; pid: number; active: boolean; minimized: boolean; maximized: boolean };
export type AppInfo = { id: string; name: string };
export type ProcessInfo = { pid: number; name: string; memMB: number; cpu: number };
export type PowerInfo = { battery: { percent: number; charging: boolean } | null; tempC: number | null };
export type SystemEvent = { time: string; source: string; id: number; message: string };
export type MediaAction = "play_pause" | "next" | "previous" | "stop";
export type PowerAction = "lock" | "sleep" | "shutdown" | "restart";
/** The only key combinations the assistant can ever press. */
export const KEYS = ["new_tab", "close_tab", "next_tab", "previous_tab", "reopen_tab", "refresh", "back", "forward", "next_window", "show_desktop", "next_desktop", "previous_desktop",
  "copy", "paste", "cut", "undo", "redo", "save", "select_all", "enter", "escape", "tab", "page_up", "page_down", "home", "end", "up", "down", "left", "right", "backspace", "find", "fullscreen", "zoom_in", "zoom_out"] as const;
export type KeyName = (typeof KEYS)[number];

export interface Host {
  readonly platform: "windows" | "linux";
  getVolume(): Promise<VolumeState>; setVolume(level: number): Promise<void>; setMuted(m: boolean): Promise<void>;
  getBrightness(): Promise<BrightnessState>; setBrightness(level: number): Promise<void>;
  windows(): Promise<WindowInfo[]>; focusWindow(id: string): Promise<void>; setWindowState(id: string, s: "minimize" | "maximize" | "restore"): Promise<void>; closeWindow(id: string): Promise<void>;
  apps(): Promise<AppInfo[]>; launch(id: string, args?: string[]): Promise<void>;
  processes(): Promise<ProcessInfo[]>; power(): Promise<PowerInfo>;
  /** Critical and error events from the operating system log, last 24 hours. */
  events(): Promise<SystemEvent[]>;
  screenshot(path: string): Promise<void>;
  key(k: KeyName): Promise<void>; typeText(t: string): Promise<void>; media(a: MediaAction): Promise<void>;
  /** Whether sound is coming out right now. Null when the system can't say. */
  playing(): Promise<boolean | null>;
  powerAction(a: PowerAction): Promise<void>;
  /** Pointer coordinates are fractions of the primary display. */
  pointer(x: number, y: number): void; button(down: boolean): void; wheel(dx: number, dy: number): void;
  dispose(): void;
}
