// File access, limited to the user's own document folders and the project folders they configured.
import { constants, copyFile, mkdir, readdir, realpath, rename, stat, readFile } from "node:fs/promises";
import path from "node:path";
import { norm, similarity } from "../core/match";

export type FileHit = { path: string; name: string; folder: string; modified: number; sizeKB: number; isDir: boolean };
const SKIP = new Set(["node_modules", "appdata", "library", "dist", "build", "target", "__pycache__", "venv", "$recycle.bin"]);
/** Types that run code when opened. The assistant never opens these. */
export const EXECUTABLE = /\.(exe|com|scr|pif|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|msi|msp|msix|appx|lnk|url|reg|jar|cpl|dll|sh|desktop|appimage|py|pyw|chm|settingcontent-ms|scf|inf|application|gadget|iso|img|vhdx?)$/i;

export class Files {
  constructor(private folders: Record<string, string>, private extraRoots: () => string[]) {}
  roots(): string[] { return [...Object.entries(this.folders).filter(([k]) => k !== "home").map(([, v]) => v), ...this.extraRoots()]; }
  folder(name: string): string | null { return this.folders[name] ?? null; }

  /** Resolves symlinks, then requires the path to sit inside an allowed folder, with no hidden segment. */
  async guard(p: string): Promise<string> {
    if (/^\\\\|^\/\//.test(p)) throw new Error("network paths are not allowed");
    const real = await realpath(p).catch(() => { throw new Error("that file no longer exists"); });
    for (const r of this.roots()) {
      const root = await realpath(r).catch(() => null); if (!root) continue;
      const rel = path.relative(root, real);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
        if (rel.split(path.sep).some((s) => s.startsWith("."))) throw new Error("hidden files are off limits");
        return real;
      }
    }
    throw new Error("that file is outside the folders I'm allowed to use");
  }

  async search(query: string, when?: string, limit = 12): Promise<FileHit[]> {
    const now = new Date(), day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), D = 86400000;
    const range: [number, number] = when === "yesterday" ? [day - D, day] : when === "today" ? [day, Infinity] : when === "this_week" || when === "recently" ? [day - 6 * D, Infinity] : when === "last_week" ? [day - 13 * D, day - 6 * D] : [-Infinity, Infinity];
    const q = norm(query), qw = q.split(" ").filter(Boolean);
    const hits: (FileHit & { rank: number })[] = []; let seen = 0; const end = Date.now() + 6000, visited = new Set<string>();
    const queue: { d: string; depth: number }[] = this.roots().map((d) => ({ d, depth: 0 }));
    while (queue.length && seen < 60000 && Date.now() < end) {
      const { d, depth } = queue.shift()!; if (visited.has(d)) continue; visited.add(d);
      for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
        seen++;
        if (e.name.startsWith(".") || e.isSymbolicLink() || SKIP.has(e.name.toLowerCase())) continue;
        const p = path.join(d, e.name), dir = e.isDirectory();
        if (dir && depth < 6) queue.push({ d: p, depth: depth + 1 });
        if (dir && !q) continue;
        const n = norm(e.name.replace(/\.[^.]+$/, ""));
        const rank = !q ? 0.5 : qw.every((w) => n.includes(w)) ? 1 : similarity(q, n);
        if (rank < 0.72 && q) continue;
        const s = await stat(p).catch(() => null); if (!s || s.mtimeMs < range[0] || s.mtimeMs >= range[1]) continue;
        hits.push({ path: p, name: e.name, folder: d, modified: s.mtimeMs, sizeKB: Math.round(s.size / 1024), isDir: dir, rank });
      }
    }
    return hits.sort((a, b) => b.rank - a.rank || b.modified - a.modified).slice(0, limit).map(({ rank: _r, ...h }) => h);
  }

  async move(from: string, toFolder: string): Promise<string> {
    const src = await this.guard(from);
    const dest = this.folder(toFolder); if (!dest) throw new Error("I don't know that destination folder");
    const target = path.join(dest, path.basename(src));
    if (await stat(target).then(() => true, () => false)) throw new Error("a file with that name is already there");
    await rename(src, target); return target;
  }
  private async free(p: string) { if (await stat(p).then(() => true, () => false)) throw new Error("something with that name is already there"); return p; }
  async copy(from: string, toFolder: string): Promise<string> {
    const src = await this.guard(from); if ((await stat(src)).isDirectory()) throw new Error("I only copy single files");
    const dest = this.folder(toFolder); if (!dest) throw new Error("I don't know that destination folder"); const target = await this.free(path.join(dest, path.basename(src)));
    await copyFile(src, target, constants.COPYFILE_EXCL); return target;
  }
  async makeFolder(name: string, inFolder: string): Promise<string> {
    const dest = this.folder(inFolder); if (!dest || inFolder === "home") throw new Error("I don't know that folder"); const target = await this.free(path.join(dest, plainName(name))); await mkdir(target); return target;
  }
  /** The kind of file never changes, so a document can't be turned into a program. */
  async renameTo(from: string, name: string): Promise<string> {
    const src = await this.guard(from), ext = (await stat(src)).isDirectory() ? "" : path.extname(src); let n = plainName(name); if (ext && n.toLowerCase().endsWith(ext.toLowerCase())) n = n.slice(0, -ext.length);
    const target = await this.free(path.join(path.dirname(src), plainName(n) + ext)); await rename(src, target); return target;
  }
}

/** A name and nothing else: no folders, no hidden or reserved names. */
export function plainName(n: string): string {
  const s = n.trim().replace(/[. ]+$/, ""); if (!s || s.length > 120 || /[\\/:*?"<>|\x00-\x1f]/.test(s) || s.startsWith(".") || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s)) throw new Error("that name isn't allowed"); return s;
}
export type Project = { name: string; path: string; remote: string | null; scripts: Record<string, string> };
export async function findProjects(roots: string[], configured: { name: string; path: string }[]): Promise<Project[]> {
  const dirs = new Map<string, string>(configured.map((c) => [c.path, c.name]));
  for (const r of roots) for (const e of await readdir(r, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || e.name.startsWith(".")) continue;
    const p = path.join(r, e.name);
    if (!dirs.has(p) && (await stat(path.join(p, ".git")).then(() => true, () => false))) dirs.set(p, e.name);
  }
  return Promise.all([...dirs].slice(0, 200).map(async ([p, name]) => {
    const cfg = await readFile(path.join(p, ".git", "config"), "utf8").catch(() => "");
    const m = cfg.match(/url\s*=\s*(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\s*$/m);
    let scripts: Record<string, string> = {};
    try { scripts = JSON.parse(await readFile(path.join(p, "package.json"), "utf8")).scripts ?? {}; } catch { /* not a Node project */ }
    return { name, path: p, remote: m?.[1] ?? null, scripts };
  }));
}
