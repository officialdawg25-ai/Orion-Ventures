import { phone } from "./device";
import { live } from "./store";
// The core is an instrument, not an ornament: the outer ring is processor load, the next is memory,
// the middle responds to the microphone and the assistant's voice, and its colour is the assistant's state.
import { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Group, IcosahedronGeometry, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, PerspectiveCamera, Points, RingGeometry, Scene, ShaderMaterial, WebGLRenderer } from "three";

export type CoreInput = { level: number; speaking: boolean; cpu: number; mem: number; tone: string; paused: boolean };
export const TONE = { idle: "#4fb8e8", listening: "#7fe3ff", thinking: "#8fa9ff", executing: "#4fb8e8", approval: "#ffa94d", off: "#4a5a68" };

function ticks(r: number, n: number, len: number, every = 0, long = 0) { const v: number[] = []; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, l = every && i % every === 0 ? long : len; v.push(Math.cos(a) * r, Math.sin(a) * r, 0, Math.cos(a) * (r + l), Math.sin(a) * (r + l), 0); } const g = new BufferGeometry(); g.setAttribute("position", new Float32BufferAttribute(v, 3)); return g; }

export function startCore(canvas: HTMLCanvasElement, read: () => CoreInput): (() => void) | null {
  let gl: WebGLRenderer; try { gl = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power", failIfMajorPerformanceCaveat: true }); } catch { return null; }
  const scene = new Scene(), cam = new PerspectiveCamera(32, 1, 0.1, 50); cam.position.z = 8.2; const all = new Group(); scene.add(all);
  const line = (o: number) => new LineBasicMaterial({ transparent: true, opacity: o, blending: AdditiveBlending, depthWrite: false }), mats: { color: Color }[] = [];
  const add = (g: BufferGeometry, o: number) => { const m = line(o), l = new LineSegments(g, m); mats.push(m); all.add(l); return l; };
  const outer = add(ticks(2.06, 120, 0.05, 10, 0.13), 0.55), mid = add(ticks(1.5, 72, 0.07), 0.35); add(ticks(1.18, 180, 0.025), 0.3);
  const arcMat = () => { const m = new MeshBasicMaterial({ transparent: true, opacity: 0.85, blending: AdditiveBlending, depthWrite: false }); mats.push(m); return m; };
  const cpu = new Mesh(new RingGeometry(1.93, 1.99, 128, 1, 0, 0.01), arcMat()), mem = new Mesh(new RingGeometry(1.7, 1.74, 128, 1, 0, 0.01), arcMat()); all.add(cpu, mem);
  const track = new MeshBasicMaterial({ color: 0x223140, transparent: true, opacity: 0.7 }); all.add(new Mesh(new RingGeometry(1.93, 1.99, 128), track), new Mesh(new RingGeometry(1.7, 1.74, 128), track)); cpu.position.z = mem.position.z = 0.01;
  const orbMat = new ShaderMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { t: { value: 0 }, l: { value: 0 }, c: { value: new Color(TONE.idle) }, px: { value: 1 } },
    vertexShader: "uniform float t,l,px; varying float f; void main(){ vec3 p=normalize(position); float n=sin(p.x*5.+t*1.1)*sin(p.y*4.-t*.9)*sin(p.z*6.+t*.7); float r=.78+n*(.035+l*.42); vec4 m=modelViewMatrix*vec4(p*r,1.); f=smoothstep(-.7,.8,(modelViewMatrix*vec4(p,0.)).z); gl_PointSize=px*(1.1+1.5*f+l*1.6); gl_Position=projectionMatrix*m; }",
    fragmentShader: "uniform vec3 c; varying float f; void main(){ float d=length(gl_PointCoord-.5); if(d>.5) discard; gl_FragColor=vec4(c,(.12+.72*f)*smoothstep(.5,.1,d)); }" });
  const orb = new Points(new IcosahedronGeometry(1, 22), orbMat); all.add(orb);
  const col = new Color(TONE.idle), goal = new Color(); let level = 0, c = 0, m = 0, last = 0, raf = 0, timer = 0, speed = 1, lc = -1, lm = -1;
  const size = () => { const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, dpr = Math.min(phone ? 1.5 : 2, devicePixelRatio); gl.setPixelRatio(dpr); gl.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); orbMat.uniforms.px.value = dpr * Math.min(w, h) / 420; };
  const ro = new ResizeObserver(size); ro.observe(canvas); size();
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const arc = (x: Mesh, a: number, b: number, v: number) => { x.geometry.dispose(); x.geometry = new RingGeometry(a, b, Math.max(2, Math.round(v * 128)), 1, Math.PI / 2 - v * Math.PI * 2, Math.max(0.001, v * Math.PI * 2)); };
  const draw = (t: number) => {
    const i = read(), rest = live.unused && !i.speaking && i.level < 0.03 && level < 0.03;
    // On a phone nobody is using, the picture comes to a stop and is drawn once a second, so the processor can sleep in between.
    speed += ((rest ? 0 : 1) - speed) * 0.08; if (rest && speed < 0.02) { speed = 0; timer = window.setTimeout(() => { raf = requestAnimationFrame(draw); }, 1000); } else raf = requestAnimationFrame(draw);
    if (t - last < (live.calm ? 95 : 30) || i.paused) return; const dt = Math.min(0.1, (t - last) / 1000) * speed; last = t;
    // The operating system gives no loudness for its own voice, so speech is shown as a steady state, not as a fake waveform.
    level += ((i.speaking ? 0.16 : i.level) - level) * 0.35; c += (i.cpu - c) * 0.12; m += (i.mem - m) * 0.12;
    goal.set(i.tone); col.lerp(goal, 0.12); for (const x of mats) x.color.copy(col); orbMat.uniforms.c.value.copy(col); orbMat.uniforms.l.value = level; if (!still) { orbMat.uniforms.t.value += dt * (1 + level * 3); orb.rotation.y += dt * 0.12; mid.rotation.z -= dt * 0.05; outer.rotation.z += dt * 0.012; }
    if (Math.abs(c - lc) > 0.002) { arc(cpu, 1.93, 1.99, (lc = c)); } if (Math.abs(m - lm) > 0.002) { arc(mem, 1.7, 1.74, (lm = m)); }
    gl.render(scene, cam);
  };
  raf = requestAnimationFrame(draw);
  const lost = (e: Event) => e.preventDefault(); canvas.addEventListener("webglcontextlost", lost);
  const wake = () => { if (timer) { clearTimeout(timer); timer = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); } }; addEventListener("pointerdown", wake);
  return () => { removeEventListener("pointerdown", wake); clearTimeout(timer); cancelAnimationFrame(raf); ro.disconnect(); canvas.removeEventListener("webglcontextlost", lost); scene.traverse((o) => { const x = o as Mesh; x.geometry?.dispose(); (x.material as MeshBasicMaterial | undefined)?.dispose?.(); }); gl.dispose(); };
}
