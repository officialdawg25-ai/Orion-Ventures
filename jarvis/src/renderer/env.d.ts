import type { Bridge } from "../core/ipc";
declare global { interface Window { jarvis: Bridge } }
declare module "*?url" { const s: string; export default s; }
declare module "*.css";
export {};
