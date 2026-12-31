import { contextBridge, ipcRenderer } from "electron";
import type { Bridge, Push } from "../core/ipc";
const call = (name: string) => (...a: unknown[]) => ipcRenderer.invoke("call", name, a);
const send = (name: string) => (...a: unknown[]) => ipcRenderer.send("send", name, a);
const api = {
  ...Object.fromEntries(["boot", "saveSettings", "setAiKey", "setKey", "arrived", "desk", "signIn", "signOut", "interrupt", "run", "hear", "approve", "reject", "audit", "hide", "desktopPointer", "pickFolder", "appIcons"].map((n) => [n, call(n)])),
  ...Object.fromEntries(["audio", "speaking", "spoke", "uiDone", "pointer", "sensors", "overlay"].map((n) => [n, send(n)])),
  on: (f: (p: Push) => void) => { const h = (_e: unknown, p: Push) => f(p); ipcRenderer.on("push", h); return () => { ipcRenderer.removeListener("push", h); }; },
} as unknown as Bridge;
contextBridge.exposeInMainWorld("jarvis", api);
