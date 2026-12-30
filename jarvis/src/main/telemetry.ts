// Real system metrics. Anything the system does not expose is null and shown as "not available".
import os from "node:os";
import { statfs } from "node:fs/promises";
import type { Host, PowerInfo } from "../core/host";

export type Stats = {
  at: number; cpuPct: number | null; cores: number; memUsedGB: number; memTotalGB: number; memPct: number;
  disk: { path: string; freeGB: number; totalGB: number; usedPct: number } | null;
  network: { connected: boolean; interfaces: string[] }; uptimeH: number; power: PowerInfo | null; selfMemMB: number; selfCpuPct: number;
  /** Phones only. */ care?: import("../core/care").Condition;
};
const GB = 1024 ** 3, r1 = (n: number) => Math.round(n * 10) / 10;

export class Telemetry {
  private prev: { idle: number; total: number } | null = null; private lastPct: number | null = null; private power: PowerInfo | null = null; private powerAt = 0;
  self: () => { memMB: number; cpuPct: number } = () => ({ memMB: r1(process.memoryUsage().rss / 1048576), cpuPct: 0 });
  constructor(private host: Host | null) { this.cpu(); }
  private cpu(): number | null {
    let idle = 0, total = 0;
    for (const c of os.cpus()) { idle += c.times.idle; total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle; }
    const p = this.prev;
    if (p && total - p.total < 200) return this.lastPct; // too short a window to mean anything
    this.prev = { idle, total };
    if (!p) return null;
    return (this.lastPct = r1(100 * (1 - (idle - p.idle) / (total - p.total))));
  }
  async read(): Promise<Stats> {
    let cpuPct = this.cpu();
    if (cpuPct === null) { await new Promise((r) => setTimeout(r, 400)); cpuPct = this.cpu(); }
    const root = process.platform === "win32" ? `${process.env.SystemDrive ?? "C:"}\\` : "/";
    const d = await statfs(root).catch(() => null);
    if (this.host && Date.now() - this.powerAt > 15000) { this.powerAt = Date.now(); this.power = await this.host.power().catch(() => null); }
    const total = os.totalmem(), used = total - os.freemem();
    const ifs = Object.entries(os.networkInterfaces()).filter(([, a]) => a?.some((x) => !x.internal && !x.address.startsWith("169.254") && !x.address.startsWith("fe80"))).map(([n]) => n);
    const self = this.self();
    return {
      at: Date.now(), cpuPct, cores: os.cpus().length, memUsedGB: r1(used / GB), memTotalGB: r1(total / GB), memPct: r1((100 * used) / total),
      disk: d ? { path: root, freeGB: r1((d.bavail * d.bsize) / GB), totalGB: r1((d.blocks * d.bsize) / GB), usedPct: r1(100 * (1 - d.bavail / d.blocks)) } : null,
      network: { connected: ifs.length > 0, interfaces: ifs }, uptimeH: r1(os.uptime() / 3600), power: this.power, selfMemMB: self.memMB, selfCpuPct: self.cpuPct,
    };
  }
}
