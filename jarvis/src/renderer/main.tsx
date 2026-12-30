import "@fontsource-variable/saira/standard.css";
import "./style.css";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { boot } from "./app-core";
createRoot(document.getElementById("root")!).render(<App />);
void boot();
