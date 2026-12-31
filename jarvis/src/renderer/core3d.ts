// The core is an instrument, not an ornament. Each thing that moves in it stands for something that is happening:
// the wave around it is the microphone, the rings that run outward are spoken words, particles gather while a request is being understood,
// a line reaches out for every service that is being asked at this moment, and the outer gauge is the device's own load.
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, ColorManagement, Group, IcosahedronGeometry, LineSegments, Mesh, PerspectiveCamera, PlaneGeometry, Points, Scene, ShaderMaterial, WebGLRenderer, type IUniform } from "three";
import type { Being } from "./state";
import { phone } from "./device";
import { live } from "./store";

// The shaders write screen colours directly.
ColorManagement.enabled = false;
export type Tone = "live" | "warn" | "bad" | "off";
export type CoreInput = { being: Being; tone: Tone; level: number; /** When the voice began its latest word. */ word: number; /** Load of the processor and the memory, 0 to 1. Null draws no gauge. */ cpu: number | null; mem: number | null; /** How far a held approval has come. */ hold: number; services: ({ busy: number; at: number; state: "ok" | "denied" | "failed" } | undefined)[]; paused: boolean };
const COLOR: Record<Tone, number> = { live: 0x00e879, warn: 0xffb224, bad: 0xff5a4d, off: 0x5f7276 };
/** Where each service sits around the core, clockwise from the top, in turns. The words beside them use the same angles. */
export const AROUND = [0.13, 0.3, 0.5, 0.7, 0.87];
/** World units from the middle to the edge of the shorter side. */
export const EDGE = 2.4, REACH = 1.98;

const HEAD = "precision highp float; uniform float t,level,tone; uniform vec3 c;";
const add = (vertexShader: string, fragmentShader: string, uniforms: Record<string, IUniform>) => new ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending, vertexShader: HEAD + vertexShader, fragmentShader: HEAD + fragmentShader, uniforms });
const rnd = (s: number) => { let x = s; return () => { x = (x * 16807) % 2147483647; return x / 2147483647; }; };

/** Everything flat: the light behind the core, the gauge, the wave of the microphone and the rings of speech. */
const DIAL = `varying vec2 p; uniform float px,cpu,mem,hold,sweep,listen,think; uniform vec4 words; uniform float mic[32]; uniform vec3 teal;
float line(float r,float R,float w){ return smoothstep(w+px,w,abs(r-R)); }
void main(){ float r=length(p), a=atan(p.x,p.y)/6.2831853; a=a<0.?a+1.:a; float i=0.; vec3 o=vec3(0.);
 float body=exp(-r*r*1.1)*mix(.1,.42,smoothstep(.25,1.,r))+exp(-r*1.7)*.12+exp(-r*r*22.)*(.55+level*.4); i+=body*(.75+level*.9+.12*sin(t*.8));
 float beam=pow(max(0.,sin(a*31.4159+t*.07)*sin(a*56.5487-t*.11)),3.)*smoothstep(2.3,.7,r)*smoothstep(.6,1.1,r)*.16; i+=beam*(1.+think);
 float k=abs(fract(a*120.)-.5)*r*.0524*2., big=step(mod(floor(a*120.+.5),10.),.5), len=mix(.05,.13,big); i+=smoothstep(.011+px,.011,.0524*r-k)*step(2.06,r)*step(r,2.06+len)*mix(.32,.8,big);
 float d=length(vec2((fract(a*72.)-.5)*r*.0873,r-1.34)); i+=smoothstep(.014+px,.012,d)*(.3+.3*think);
 i+=line(r,1.52,.003)*.3;
 if(cpu>=0.){ i+=line(r,1.96,.016)*(a<cpu?.8:.07); i+=line(r,1.84,.009)*(a<mem?.55:.06); }
 float x=a*32., h=mix(mic[int(mod(floor(x),32.))],mic[int(mod(floor(x)+1.,32.))],smoothstep(0.,1.,fract(x))); float wave=abs(r-1.52)-h*.34; i+=listen*(smoothstep(px*2.,0.,abs(wave))*.9+smoothstep(.02,-.05,wave)*.13);
 for(int n=0;n<4;n++){ float g=words[n]; if(g<1.4){ i+=line(r,.95+g*.9,.006+g*.012)*(1.4-g)*.55; } }
 if(sweep>0.){ float s=fract(a-t*.35); i+=line(r,1.68,.012)*pow(s,3.)*sweep; }
 if(hold>0.) i+=line(r,1.68,.03)*(a<hold?1.:.12);
 o=c*i; float al=clamp(i,0.,1.); gl_FragColor=vec4(o/max(al,.001),al); }`;
/** The luminous sphere, with bands that drift like a magnetic field. */
const SHELL_V = "varying vec3 n,q; varying float rim; void main(){ q=normalize(position); float w=sin(q.x*5.+t*1.1)*sin(q.y*4.-t*.9)*sin(q.z*6.+t*.7); vec3 s=q*(.86+w*(.018+level*.2)); vec4 m=modelViewMatrix*vec4(s,1.); n=normalize(normalMatrix*q); rim=1.-abs(dot(n,normalize(-m.xyz))); gl_Position=projectionMatrix*m; }";
const SHELL_F = "varying vec3 n,q; varying float rim; uniform float think; uniform vec3 teal; void main(){ vec3 w=q+.35*sin(q.yzx*3.1+t*.35)+.14*sin(q.zxy*7.3-t*.6); float f=abs(sin(w.x*6.+w.y*4.+t*.5)), g=abs(sin(w.y*9.-w.z*5.-t*.4)); float band=pow(1.-f,14.)*.75+pow(1.-g,18.)*.5; float i=pow(rim,2.3)*1.05+band*(.5+level*1.3+think*.45)*(.35+rim)+.05; vec3 k=mix(c,teal,band*.45*step(tone,.5)); gl_FragColor=vec4(mix(k,vec3(.93,1.,.97),pow(rim,7.)*.35),i); }";
/** Dust on slow orbits. While a request is being understood it streams inward. */
const DUST_V = "attribute vec4 s; uniform float px,think,quiet; varying float f; void main(){ float h=s.w, sp=(.05+.1*fract(h*7.))*(1.+level*2.), a=s.x+t*sp; float r=mix(1.02,2.02,pow(s.y,1.5)); float in_=fract(h+t*.22); r=mix(r,mix(2.05,.28,in_*in_),think); r+=level*.22*sin(h*40.+t*3.); vec3 p=vec3(cos(a)*r,sin(a)*r*cos(s.z),sin(a)*r*sin(s.z)); vec4 m=modelViewMatrix*vec4(p,1.); f=(.4+.9*fract(h*13.))*smoothstep(-2.4,1.6,m.z+8.)*mix(1.,sin(in_*3.1416),think)*quiet; gl_PointSize=px*(2.+3.4*fract(h*29.))*(1.+level*.8); gl_Position=projectionMatrix*m; }";
const DUST_F = "varying float f; void main(){ float d=length(gl_PointCoord-.5); if(d>.5) discard; gl_FragColor=vec4(c,f*smoothstep(.5,0.,d)); }";
/** Neural pathways over the sphere. A pulse runs along each. */
const NET_V = "attribute vec2 s; varying vec2 v; varying float z; void main(){ v=s; vec4 m=modelViewMatrix*vec4(position*(1.+level*.1),1.); z=smoothstep(-9.1,-7.2,m.z); gl_Position=projectionMatrix*m; }";
const NET_F = "varying vec2 v; varying float z; uniform float think; void main(){ float q=fract(t*(.12+think*.5)+v.y); float d=abs(v.x-q); gl_FragColor=vec4(c,(.09+.8*exp(-d*d*60.)*(.35+think*.65+level))*z); }";
/** One bundle of lines for each service. It is drawn only while that service is being asked, and a moment longer to show how it went. */
const LINK_V = "attribute vec3 s; uniform float on[5]; uniform vec3 hue[5]; varying float k,u,h; varying vec3 q; void main(){ int n=int(s.x+.5); u=s.y; h=s.z; k=on[n]; q=hue[n]; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }";
const LINK_F = "varying float k,u,h; varying vec3 q; void main(){ if(k<.01||u>k*1.05) discard; float w=fract(u*1.5-t*.9+h); gl_FragColor=vec4(q,min(1.,k)*(.22+.78*pow(w,5.))); }";
const NODE_V = "attribute float s; uniform float on[5]; uniform vec3 hue[5]; uniform float px; varying float k; varying vec3 q; void main(){ int n=int(s+.5); k=on[n]; q=hue[n]; gl_PointSize=px*26.*min(1.,k); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }";
const NODE_F = "varying float k; varying vec3 q; void main(){ if(k<.6) discard; float d=length(gl_PointCoord-.5)*2.; float i=smoothstep(.34,.24,d)+smoothstep(.12,.0,abs(d-.7))*(.5+.4*sin(t*5.)); if(i<.02) discard; gl_FragColor=vec4(q,i); }";

function dust(n: number) { const r = rnd(7), v = new Float32Array(n * 4); for (let i = 0; i < n; i++) v.set([r() * 6.283, r(), Math.acos(2 * r() - 1), r()], i * 4); const g = new BufferGeometry(); g.setAttribute("position", new BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute("s", new BufferAttribute(v, 4)); return g; }
function net(n: number) {
  const p = Array.from({ length: n }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / n, a = i * 2.39996, r = Math.sqrt(1 - y * y); return [Math.cos(a) * r, y, Math.sin(a) * r]; }), at: number[] = [], s: number[] = [], r = rnd(11);
  p.forEach((a, i) => { const near = p.map((b, k) => [k, (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2]).filter(([k]) => k > i).sort((x, y) => x[1] - y[1]).slice(0, 3); for (const [k] of near) { const h = r(), N = 6; for (let q = 0; q < N; q++) for (const e of [q / N, (q + 1) / N]) { const m = [0, 1, 2].map((d) => a[d] + (p[k][d] - a[d]) * e), l = Math.hypot(...m) / 1.02; at.push(m[0] / l, m[1] / l, m[2] / l); s.push(e, h); } } });
  const g = new BufferGeometry(); g.setAttribute("position", new BufferAttribute(new Float32Array(at), 3)); g.setAttribute("s", new BufferAttribute(new Float32Array(s), 2)); return g;
}
function links() {
  const at: number[] = [], s: number[] = [], N = 36; AROUND.forEach((turn, i) => { const a = turn * Math.PI * 2, d = [Math.sin(a), Math.cos(a)], side = [d[1], -d[0]]; for (let k = 0; k < 4; k++) { const b = (k - 1.5) * 0.13, pt = (u: number) => { const r = 0.86 + (REACH - 0.86) * u, w = Math.sin(u * Math.PI) * b + Math.sin(u * 9 + k) * 0.012; return [d[0] * r + side[0] * w, d[1] * r + side[1] * w, 0]; }; for (let q = 0; q < N; q++) for (const u of [q / N, (q + 1) / N]) { at.push(...pt(u)); s.push(i, u, k * 0.27); } } });
  const g = new BufferGeometry(); g.setAttribute("position", new BufferAttribute(new Float32Array(at), 3)); g.setAttribute("s", new BufferAttribute(new Float32Array(s), 3)); return g;
}
function ends() { const g = new BufferGeometry(); g.setAttribute("position", new BufferAttribute(new Float32Array(AROUND.flatMap((x) => [Math.sin(x * 6.28319) * REACH, Math.cos(x * 6.28319) * REACH, 0])), 3)); g.setAttribute("s", new BufferAttribute(new Float32Array([0, 1, 2, 3, 4]), 1)); return g; }

const DUST = [500, 1800, 5200], GATE = [30, 14, 0], SHARP = [1, 1.5, 2];
/** How much this device can probably draw. Only a first guess: the measured speed decides after that. */
function guess(gl: WebGLRenderer): number {
  const c = gl.getContext(), x = c.getExtension("WEBGL_debug_renderer_info"), name = String(x ? c.getParameter(x.UNMASKED_RENDERER_WEBGL) : ""), mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 8, cores = navigator.hardwareConcurrency || 4;
  return /swiftshader|llvmpipe|software|basic render/i.test(name) || mem <= 3 ? 0 : cores <= 4 || (phone && mem < 8) ? 1 : 2;
}

export function startCore(canvas: HTMLCanvasElement, read: () => CoreInput): (() => void) | null {
  let gl: WebGLRenderer; try { gl = new WebGLRenderer({ canvas, alpha: true, antialias: !phone, powerPreference: phone ? "low-power" : "high-performance", failIfMajorPerformanceCaveat: true }); } catch { return null; }
  let tier = guess(gl); live.tier = tier; const scene = new Scene(), cam = new PerspectiveCamera(32, 1, 0.1, 60), turn = new Group(); scene.add(turn);
  const teal = new Color(0x00cdb5), col = new Color(COLOR.live), goal = new Color(), mic = new Float32Array(32), words = [9, 9, 9, 9], on = new Float32Array(5), hue = AROUND.map(() => teal.clone());
  const u: Record<string, IUniform> = { t: { value: 0 }, level: { value: 0 }, tone: { value: 0 }, c: { value: col }, teal: { value: teal }, px: { value: 0.01 }, think: { value: 0 }, listen: { value: 0 }, sweep: { value: 0 }, hold: { value: 0 }, cpu: { value: -1 }, mem: { value: 0 }, mic: { value: mic }, words: { value: words }, on: { value: on }, hue: { value: hue }, quiet: { value: 1 } }, dot = { value: 1 };
  const flat = new PlaneGeometry(EDGE * 2.6, EDGE * 2.6), dial = new Mesh(flat, add("varying vec2 p; void main(){ p=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }", DIAL, u));
  const shell = new Mesh(new IcosahedronGeometry(1, 20), add(SHELL_V, SHELL_F, u)), dots = new Points(dust(DUST[tier]), add(DUST_V, DUST_F, { ...u, px: dot })), web = new LineSegments(net(tier ? 84 : 48), add(NET_V, NET_F, u)), link = new LineSegments(links(), add(LINK_V, LINK_F, u)), node = new Points(ends(), add(NODE_V, NODE_F, { ...u, px: dot }));
  for (const o of [dial, dots, web, shell, link, node]) o.frustumCulled = false; turn.add(web, shell); scene.add(dial, dots, turn, link, node); dots.rotation.x = 0.35;
  const size = () => { const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, r = Math.min(SHARP[tier], devicePixelRatio), low = Math.min(w, h); gl.setPixelRatio(r); gl.setSize(w, h, false); cam.aspect = w / h; cam.position.z = EDGE / Math.tan((16 * Math.PI) / 180) / Math.min(1, w / h); cam.updateProjectionMatrix(); u.px.value = (EDGE * 2) / (low * r); dot.value = (r * low) / 420; };
  const ro = new ResizeObserver(size); ro.observe(canvas); size();
  const calm = matchMedia("(prefers-reduced-motion: reduce)"); let level = 0, last = 0, raf = 0, timer = 0, speed = 1, word = 0, slot = 0, drawn = 0, since = 0, slow = 0, rate = -1;
  const near = (k: string, to: number, by = 0.1) => { u[k].value += (to - u[k].value) * by; };
  const draw = (now: number) => {
    const i = read(), idle = live.unused && !i.services.some((s) => s?.busy) && !["speaking", "warning", "thinking", "executing"].includes(i.being) && i.level < 0.03 && level < 0.03;
    // On a phone nobody is using, the picture comes to a stop and is drawn once a second, so the processor can sleep in between.
    speed += ((idle ? 0 : 1) - speed) * 0.08; if (idle && speed < 0.02) { speed = 0; timer = window.setTimeout(() => { raf = requestAnimationFrame(draw); }, 1000); } else raf = requestAnimationFrame(draw);
    // Half the pictures are enough on a phone while nothing is going on.
    const gate = live.calm ? 95 : phone && i.being === "idle" ? 30 : GATE[tier]; if (gate !== rate) { rate = gate; since = drawn = slow = 0; } if (now - last < gate || i.paused) { if (i.paused) since = drawn = 0; return; } const gap = now - last, dt = Math.min(0.1, gap / 1000) * speed; last = now;
    // The picture is made simpler when it can't be drawn in time, measured over two seconds.
    drawn++; if (!since || speed < 1 - 1e-3 && idle) { since = now; drawn = 0; } else if (now - since > 2000) { live.fps = Math.round((drawn * 10000) / (now - since)) / 10; const want = 1000 / (gate > 16.7 ? Math.ceil(gate / 16.7) * 16.7 : 16.7); if (!live.calm && tier && live.fps < want * 0.72) { if (++slow > 1) { tier--; live.tier = tier; slow = 0; dots.geometry.setDrawRange(0, DUST[tier]); size(); } } else slow = 0; since = now; drawn = 0; }
    const b = i.being, still = calm.matches, talk = b === "speaking";
    // The operating system gives no loudness for its own voice. What moves is the start of each spoken word, which it does report.
    if (live.word !== word) { word = live.word; for (let n = 3; n; n--) words[n] = words[n - 1]; words[0] = 0; } for (let n = 0; n < 4; n++) words[n] = talk || words[n] < 1.4 ? words[n] + dt * 1.5 : 9;
    const beat = talk ? 0.1 + 0.26 * Math.exp(-(now - i.word) / 190) : i.level; level += (beat - level) * 0.35; u.level.value = level;
    if (b === "listening") { mic[slot = (slot + 1) % 32] = i.level; } else for (let n = 0; n < 32; n++) mic[n] *= 0.9;
    near("listen", b === "listening" ? 1 : 0, 0.15); near("think", b === "thinking" ? 1 : b === "investigating" || b === "presenting" ? 0.35 : 0, 0.05); near("sweep", b === "executing" ? 1 : 0); near("quiet", b === "offline" ? 0.25 : 1); u.hold.value = i.hold;
    if (i.cpu !== null) { if (u.cpu.value < 0) u.cpu.value = 0; near("cpu", i.cpu, 0.12); near("mem", i.mem ?? 0, 0.12); } else u.cpu.value = -1;
    i.services.forEach((s, n) => { const active = s && (s.busy > 0 || now - s.at < 2600); on[n] += ((active ? 1 : 0) - on[n]) * (active ? 0.14 : 0.07); if (s) hue[n].lerp(goal.set(s.busy || s.state === "ok" ? 0x00cdb5 : s.state === "denied" ? 0x9fb0b2 : 0xff5a4d), 0.2); });
    goal.set(COLOR[i.tone]); col.lerp(goal, 0.12); u.tone.value = i.tone === "live" ? 0 : 1;
    if (!still) { const k = b === "offline" ? 0.15 : 1 + u.think.value * 0.8; u.t.value += dt * k * (1 + level * 2); turn.rotation.y += dt * 0.14 * k; turn.rotation.x = 0.22 + Math.sin(u.t.value * 0.13) * 0.12; dots.rotation.y += dt * 0.05; }
    gl.render(scene, cam);
  };
  raf = requestAnimationFrame(draw);
  const lost = (e: Event) => e.preventDefault(); canvas.addEventListener("webglcontextlost", lost);
  const wake = () => { if (timer) { clearTimeout(timer); timer = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); } }; for (const e of ["pointerdown", "jarvis-wake"]) addEventListener(e, wake);
  return () => { for (const e of ["pointerdown", "jarvis-wake"]) removeEventListener(e, wake); clearTimeout(timer); cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener("webglcontextlost", lost); for (const o of [dial, dots, web, shell, link, node]) { o.geometry.dispose(); (o.material as ShaderMaterial).dispose(); } gl.dispose(); };
}
