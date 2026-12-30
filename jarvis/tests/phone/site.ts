// Serves the built phone page the way Cloudflare does: under /jarvis/, with the site's real _headers file.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs"; import { createServer, type Server } from "node:http"; import path from "node:path";
const TYPE: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".task": "application/octet-stream" };
export function headersFor(url: string, file = path.resolve("../public/_headers")) {
  const h: Record<string, string> = {}; let on = false;
  for (const l of readFileSync(file, "utf8").split("\n")) { if (!l.trim() || l.startsWith("#")) continue; if (/^\S/.test(l)) { const p = l.trim(); on = p.endsWith("*") ? url.startsWith(p.slice(0, -1)) : url === p; continue; } if (!on) continue; const t = l.trim(); if (t.startsWith("! ")) delete h[t.slice(2).toLowerCase()]; else { const i = t.indexOf(":"); h[t.slice(0, i).toLowerCase()] = t.slice(i + 1).trim(); } }
  return h;
}
export function serve(dir: string): Promise<{ url: string; server: Server }> {
  const server = createServer((q, r) => { const u = decodeURIComponent(new URL(q.url!, "http://x").pathname); let f = path.join(dir, u.replace(/^\/jarvis\//, "")); if (u.endsWith("/")) f = path.join(f, "index.html"); if (!f.startsWith(dir) || !existsSync(f) || statSync(f).isDirectory()) { r.writeHead(404).end(); return; } r.writeHead(200, { ...headersFor(u), "content-type": TYPE[path.extname(f)] ?? "application/octet-stream", "content-length": statSync(f).size }); if (q.method === "HEAD") r.end(); else createReadStream(f).pipe(r); });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/jarvis/`, server })));
}
