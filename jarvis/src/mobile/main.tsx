import "@fontsource-variable/saira/standard.css";
import "../renderer/style.css";
import "./mobile.css";
import { createRoot } from "react-dom/client";
import type { Native } from "./android";
// The bridge has to exist before the interface is loaded, because the interface decides what to show from it.
const native = (window as unknown as { JarvisNative?: Native }).JarvisNative;
document.body.classList.add("phone", native ? "android" : "web");
window.jarvis = native ? (await import("./android")).android(native) : (await import("./web")).web(__VERSION__);
const [{ App }, { boot }] = await Promise.all([import("../renderer/App"), import("../renderer/app-core")]);
createRoot(document.getElementById("root")!).render(<App />);
dispatchEvent(new Event("jarvis:ready"));
void boot();
