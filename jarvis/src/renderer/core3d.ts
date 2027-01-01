// The intelligence core. Written straight for the graphics chip, without a library, because a phone has to load and draw it.
// Everything that moves in it has a cause: the microphone's level, the moment a word is spoken, a source that is being read, an action under way. At rest it only breathes.
import type { Mode } from "../core/desk/signal";
import { phone } from "./device";
import { spot } from "./now";
import { live } from "./store";

export type CoreLink = { state: "quiet" | "busy" | "ok" | "failed" };
export type CoreInput = { mode: Mode; level: number; word: number; links: CoreLink[]; /** 0 to 1, or null when the amount is not known. */ progress: number | null; paused: boolean };
/** Deep and bright colour of each state. */
export const TONE: Record<Mode, [string, string]> = { idle: ["#00795a", "#00e879"], listening: ["#00907f", "#4dffc3"], thinking: ["#008f86", "#00ff85"], investigating: ["#008f86", "#00ff85"], executing: ["#00a06a", "#9bffcf"], speaking: ["#00a674", "#c9ffe6"], approval: ["#8a5200", "#ffb454"], warning: ["#7c2a1c", "#ff8a5c"], offline: ["#22302f", "#82949a"] };
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
/** How much is drawn. Chosen from the device, then lowered when the measured frame rate says so. */
export const TIERS = [{ points: 1400, strands: 1, waves: 2, dpr: 1 }, { points: 3600, strands: 2, waves: 4, dpr: 1.5 }, { points: 9000, strands: 3, waves: 6, dpr: 2 }] as const;
export function firstTier(n: { deviceMemory?: number; hardwareConcurrency?: number }, onPhone: boolean): 0 | 1 | 2 { const mem = n.deviceMemory ?? (onPhone ? 4 : 8), cpu = n.hardwareConcurrency ?? 4; return mem <= 2 || cpu <= 2 ? 0 : onPhone || mem < 8 || cpu < 6 ? 1 : 2; }

const PARTICLES = `#version 300 es
in vec4 a; uniform float t, lv, beat, pull, near, px; uniform vec2 asp; out float f; out float h;
void main(){ vec3 p=a.xyz; float s=a.w, ca=cos(t*.11), sa=sin(t*.11); p=vec3(p.x*ca+p.z*sa,p.y,p.z*ca-p.x*sa);
 float n=sin(p.x*4.3+t*.8)*sin(p.y*3.7-t*.6)*sin(p.z*5.1+t*.5), w=sin(p.y*9.-t*2.2+s*6.28);
 float r=.56+n*.045+lv*(.16*abs(w)+.09*s)+beat*.07*(.4+s);
 if(s>.72) r+=.05+.22*fract(s*37.+t*.035)*(1.-pull);            // dust around the sphere
 float c=fract(s*13.+t*.42); r=mix(r,mix(r*1.3,.10,c),pull*step(.45,s)); // thinking: part of the dust runs inward
 r*=1.+.018*sin(t*.9)*(1.-pull);
 vec3 q=p*r; float z=2.6-q.z; vec2 v=q.xy*2.6/z*asp; f=smoothstep(-.62,.62,q.z); h=s; gl_Position=vec4(v,0.,1.); gl_PointSize=px*(.9+1.5*f+lv*1.3+near*.4)*(s>.97?2.1:1.); }`;
const PFRAG = `#version 300 es
precision mediump float; in float f; in float h; uniform vec3 deep, hot; uniform float dim; out vec4 o;
void main(){ float d=length(gl_PointCoord-.5); float k=smoothstep(.5,.08,d)*(.10+.80*f)*dim; o=vec4(mix(deep,hot,f*.75+h*.25)*k,k); }`;
const QUAD = `#version 300 es
in vec2 a; out vec2 u; void main(){ u=a; gl_Position=vec4(a,0.,1.); }`;
/** The light inside, the field lines and the thin rings, in one pass. */
const FIELD = `#version 300 es
precision highp float; in vec2 u; uniform vec2 asp; uniform float t, lv, beat, dim, prog, spin, waves, think; uniform vec3 deep, hot; out vec4 o;
float line(float d,float w){ return smoothstep(w,0.,abs(d)); }
void main(){ vec2 p=u/asp; float r=length(p), g=atan(p.y,p.x), e=fwidth(r)*1.3; vec3 c=vec3(0.);
 float glow=exp(-r*r*9.)*(.34+lv*.5+beat*.45+think*.16)+exp(-r*3.4)*.11; c+=mix(deep,hot,exp(-r*6.))*glow;
 if(waves>2.&&r<.6){ vec2 q=p*4.2+vec2(t*.05,-t*.04); float v=0.; for(float i=0.;i<3.;i++){ q+=vec2(sin(q.y*1.7+t*.21+i),cos(q.x*1.5-t*.17-i*2.))*.75; v+=smoothstep(.09,0.,abs(sin(q.x+q.y*.6)))*(.5-.12*i); } c+=mix(deep,hot,v*.5)*v*(1.-r/.6)*(.20+think*.55+lv*.5+beat*.3); } // nerve paths: faint at rest, bright while thinking
 c+=hot*exp(-r*r*60.)*(.30+beat*.5+lv*.4);
 c+=hot*exp(-pow((r-.575)*13.,2.))*.10*(.7+.5*dot(normalize(p+1e-4),vec2(-.5,.8)));          // the sphere's lit edge
 for(float i=0.;i<waves;i++){ float k=2.+i, a=(.012+.006*i)*(1.+lv*5.+beat*3.), q=.66+.035*i+a*sin(g*k+t*(.5+.17*i)*(mod(i,2.)<1.?1.:-1.))+a*.5*sin(g*(k*2.+1.)-t*.7); c+=mix(deep,hot,.35+.1*i)*line(r-q,e)*(.30-.03*i+lv*.5); }
 float tick=line(r-.93,e*.9)*.22+step(.945,r)*step(r,.965)*smoothstep(.93,.97,cos(g*72.))*.30; c+=deep*tick*1.4;
 if(prog>=0.){ float b=mod(1.5707963-g,6.2831853)/6.2831853; c+=hot*line(r-.93,e*2.2)*step(b,prog)*.95; }
 else if(spin>0.){ float b=fract((g+t*1.9)/6.2831853); c+=hot*line(r-.93,e*2.)*smoothstep(.70,1.,b)*spin*.9; }
 c*=dim; o=vec4(c,max(c.r,max(c.g,c.b))); }`;
/** A pathway from the core to one service. Light runs along it only while that service is being asked. */
const PATH = `#version 300 es
in vec4 a; uniform float act[6]; uniform vec2 asp; uniform float t; out float s; out float k; void main(){ int i=int(a.w); k=act[i]; s=a.z; float j=fract(a.w)*10.; vec2 p=a.xy; p+=.012*vec2(sin(t*1.3+a.z*7.+j*2.),cos(t*1.1+a.z*6.+j))*a.z*(1.-a.z)*4.; gl_Position=vec4(p*asp,0.,1.); }`;
const PATHF = `#version 300 es
precision highp float; in float s; in float k; uniform float t; uniform vec3 deep, hot; out vec4 o;
void main(){ float run=pow(fract(s*1.4-t*1.1),6.)+pow(fract(-s*1.2-t*.8),9.); vec3 c; float a; if(k>2.5){ c=vec3(1.,.42,.36); a=.55; } else if(k>1.5){ c=mix(deep,hot,.6); a=.42; } else if(k>.5){ c=hot; a=.28+run; } else { c=deep; a=.13; } a*=smoothstep(0.,.12,s); o=vec4(c*a,a); }`;

/** Whether a device has so much left over that the picture may become finer. */
export const more = (fps: number, cost: number, calm: boolean) => !calm && fps > 26 && cost < 40;
/**
 * Keeps the drawing from getting ahead of the device. Pictures that pile up unfinished block the app, until taps are no longer answered.
 * A new one is sent only when the last is done, and when drawing is slow, the device gets more time without it than with it.
 */
export function pacer() {
  let cost = 50, free = 0; const out: number[] = [];
  return {
    get cost() { return cost; },
    /** Looks at the oldest picture. True: it is finished (or given up after four seconds), and no longer counts. */
    settle(now: number, done: boolean, measured: boolean) { if (!out.length || (!done && now - out[0] < 4000)) return false; const c = Math.min(300, now - out.shift()!); if (measured) { cost += (c - cost) * (c < cost ? 0.5 : 0.35); free = now + (cost > 34 ? (cost - 34) * 1.5 : 0); } return true; },
    /** How long the device is still left alone. */
    wait: (now: number) => Math.max(0, free - now),
    may: (now: number) => out.length < (cost > 40 ? 1 : 2) && now >= free,
    sent: (now: number) => void out.push(now),
  };
}
export function startCore(canvas: HTMLCanvasElement, read: () => CoreInput): (() => void) | null {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: true }); if (!gl) return null;
  const made: WebGLProgram[] = [], prog = (v: string, f: string) => { const p = gl.createProgram()!; for (const [k, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) { const x = gl.createShader(k)!; gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); gl.deleteShader(x); } gl.bindAttribLocation(p, 0, "a"); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "shader"); made.push(p); const at = new Map<string, WebGLUniformLocation | null>(); return { p, u: (n: string) => { if (!at.has(n)) at.set(n, gl.getUniformLocation(p, n)); return at.get(n)!; } }; };
  const bufs: WebGLBuffer[] = [], vaos: WebGLVertexArrayObject[] = [], shape = (n: number) => { const v = gl.createVertexArray()!, b = gl.createBuffer()!; bufs.push(b); vaos.push(v); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, n, gl.FLOAT, false, 0, 0); return { v, fill: (d: Float32Array) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); } }; };
  let dots: ReturnType<typeof prog>, field: ReturnType<typeof prog>, path: ReturnType<typeof prog>; try { field = prog(QUAD, FIELD); dots = prog(PARTICLES, PFRAG); path = prog(PATH, PATHF); } catch (e) { console.warn("The core's live picture can't be drawn here:", e instanceof Error ? e.message : e); return null; }
  const quad = shape(2), cloud = shape(4), ways = shape(4); quad.fill(new Float32Array([-1, -1, 3, -1, -1, 3]));
  // A phone starts with the light picture, because starting is when it has most to do, and gets more once it has shown that it keeps up.
  const top = firstTier(navigator as never, !!phone); let tier: number = live.core?.tier ?? (phone ? 0 : top), links = read().links.length, seg = 0; const SEG = 26, pts = new Float32Array(TIERS[Math.max(tier, top)].points * 4);
  // Evenly spread over the sphere, in an order that stays even when fewer are drawn.
  const rnd = (i: number) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); }; for (let i = 0; i < pts.length / 4; i++) { const y = 1 - 2 * ((i * 0.7548776662) % 1), r = Math.sqrt(1 - y * y), g = ((i * 0.5698402909) % 1) * Math.PI * 2; pts.set([Math.cos(g) * r, y, Math.sin(g) * r, rnd(i)], i * 4); } cloud.fill(pts);
  const route = () => { const s = TIERS[tier].strands, out: number[] = []; for (let i = 0; i < links; i++) { const q = spot(i, links), ex = (q.x - 0.5) * 2, ey = (0.5 - q.y) * 2, l = Math.hypot(ex, ey); for (let j = 0; j < s; j++) { const off = (j - (s - 1) / 2) * 0.16, nx = -ey / l, ny = ex / l; let px = 0, py = 0; for (let k = 0; k <= SEG; k++) { const m = k / SEG, b = Math.sin(m * Math.PI) * off, x = ex * (0.5 + 0.5 * m) + nx * b, y = ey * (0.5 + 0.5 * m) + ny * b; if (k) out.push(px, py, (k - 1) / SEG, i + j / 10, x, y, m, i + j / 10); px = x; py = y; } } } seg = out.length / 4; ways.fill(new Float32Array(out)); };
  route();
  let W = 1, H = 1, ax = 1, ay = 1, px = 1; const size = () => { const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, d = Math.min(TIERS[tier].dpr, devicePixelRatio), m = Math.min(w, h); W = canvas.width = Math.round(w * d); H = canvas.height = Math.round(h * d); ax = m / w; ay = m / h; px = (d * m) / 300; };
  const ro = new ResizeObserver(size); ro.observe(canvas); size();
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches, ease = { lv: 0, beat: 0, pull: 0, think: 0, dim: 1, spin: 0, near: 0, prog: 0 }, deep = rgb(TONE.idle[0]), hot = rgb(TONE.idle[1]), act = new Float32Array(6);
  let last = 0, raf = 0, timer = 0, speed = 1, time = 0, gone = false, n = 0, since = 0, slow = 0, fast = 0, fell = false, heavy = 0; const pace = pacer(), fences: WebGLSync[] = [];
  const draw = (now: number) => {
    const i = read(), quiet = i.mode === "idle" || i.mode === "offline" || i.mode === "listening", rest = live.unused && quiet && i.level < 0.03 && ease.lv < 0.03;
    // On a phone nobody is using, the picture comes to a stop and is drawn once a second, so the processor can sleep in between.
    speed += ((rest ? 0 : 1) - speed) * 0.08; if (rest && speed < 0.02) { speed = 0; n = 0; }
    // Asking for a picture costs something too, even when none is drawn. So nothing is asked for while the core is out of sight, at rest, or leaving the device alone.
    const nap = i.paused ? 250 : speed ? Math.max(live.strained ? 500 : 0, pace.wait(now)) : 1000; if (nap > 20) timer = window.setTimeout(() => { timer = 0; raf = requestAnimationFrame(draw); }, nap); else raf = requestAnimationFrame(draw);
    // At rest thirty pictures a second look the same as sixty and cost half. While something happens it runs as fast as the screen does, on a device that can.
    const want = live.calm ? 95 : tier === 2 && !quiet ? 0 : 30; if (i.paused || gone) { n = 0; return; } while (fences.length && pace.settle(now, gl.getSyncParameter(fences[0], gl.SYNC_STATUS) === gl.SIGNALED, speed > 0)) gl.deleteSync(fences.shift()!); if (now - last < want || !pace.may(now)) return; const gap = now - last, dt = Math.min(0.1, gap / 1000) * speed; last = now;
    if (speed > 0.9) { if (!n) since = now; if (++n > 45) { const fps = ((n - 1) * 1000) / (now - since); live.core = { fps: Math.round(fps), tier, size: `${W} by ${H}` }; n = 0; slow = fps < (live.calm ? 7 : 22) ? slow + 1 : 0; if (slow > 1 && tier > 0) { slow = 0; fell = true; tier--; live.core.tier = tier; size(); route(); } fast = more(fps, pace.cost, live.calm) ? fast + 1 : 0; if (fast > 1 && tier < top && !fell) { fast = 0; tier++; live.core.tier = tier; size(); route(); } } }
    if (speed > 0.9 && pace.cost > 120) { if (++heavy > 3 && tier > 0) { heavy = 0; n = 0; fell = true; tier--; if (live.core) live.core.tier = tier; size(); route(); } } else heavy = 0;
    const k = 1 - Math.exp(-dt * 9), to = (a: keyof typeof ease, v: number, q = k) => { ease[a] += (v - ease[a]) * q; }; to("lv", i.mode === "listening" ? i.level : 0, 0.4); to("beat", i.mode === "speaking" ? Math.exp(-(now - i.word) / 190) : 0, 0.55); to("pull", i.mode === "thinking" ? 1 : i.mode === "investigating" ? 0.45 : 0); to("think", i.mode === "thinking" || i.mode === "investigating" ? 1 : 0); to("dim", i.mode === "offline" ? 0.55 : 1); to("spin", (i.mode === "executing" || i.mode === "investigating") && i.progress === null ? 1 : 0); to("prog", i.progress ?? 0, 0.2);
    const [a, b] = TONE[i.mode].map(rgb); for (let c = 0; c < 3; c++) { deep[c] += (a[c] - deep[c]) * k; hot[c] += (b[c] - hot[c]) * k; } if (!still) time += dt * (1 + ease.lv * 1.6 + ease.think * 0.9);
    if (i.links.length !== links) { links = i.links.length; route(); } i.links.forEach((l, j) => { act[j] = { quiet: 0, busy: 1, ok: 2, failed: 3 }[l.state]; });
    gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    const use = (x: typeof dots, v: WebGLVertexArrayObject) => { gl.useProgram(x.p); gl.bindVertexArray(v); gl.uniform2f(x.u("asp"), ax, ay); gl.uniform1f(x.u("t"), time); gl.uniform3fv(x.u("deep"), deep); gl.uniform3fv(x.u("hot"), hot); gl.uniform1f(x.u("lv"), ease.lv); gl.uniform1f(x.u("beat"), ease.beat); gl.uniform1f(x.u("dim"), ease.dim); };
    use(field, quad.v); gl.uniform1f(field.u("think"), ease.think); gl.uniform1f(field.u("waves"), TIERS[tier].waves); gl.uniform1f(field.u("prog"), i.progress === null ? -1 : ease.prog); gl.uniform1f(field.u("spin"), ease.spin); gl.drawArrays(gl.TRIANGLES, 0, 3);
    use(path, ways.v); gl.uniform1fv(path.u("act[0]"), act); gl.drawArrays(gl.LINES, 0, seg);
    use(dots, cloud.v); gl.uniform1f(dots.u("pull"), still ? 0 : ease.pull); gl.uniform1f(dots.u("near"), ease.near); gl.uniform1f(dots.u("px"), px); gl.drawArrays(gl.POINTS, 0, Math.min(pts.length / 4, TIERS[tier].points));
    const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); if (f) { fences.push(f); pace.sent(now); }
  };
  raf = requestAnimationFrame(draw);
  // The system may take the graphics chip away from an app in the background. The page then starts the core again when it comes back.
  const lost = (e: Event) => { e.preventDefault(); gone = true; }, back = () => canvas.dispatchEvent(new Event("core-again", { bubbles: true })); canvas.addEventListener("webglcontextlost", lost); canvas.addEventListener("webglcontextrestored", back);
  const wake = () => { if (timer) { clearTimeout(timer); timer = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); } }; addEventListener("pointerdown", wake); addEventListener("jarvis-wake", wake);
  return () => { removeEventListener("pointerdown", wake); removeEventListener("jarvis-wake", wake); clearTimeout(timer); cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener("webglcontextlost", lost); canvas.removeEventListener("webglcontextrestored", back); for (const f of fences) gl.deleteSync(f); for (const p of made) gl.deleteProgram(p); for (const x of bufs) gl.deleteBuffer(x); for (const x of vaos) gl.deleteVertexArray(x); };
}
