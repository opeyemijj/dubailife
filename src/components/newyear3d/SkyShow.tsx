"use client";

// The New Year Sky Show: Dubai Life's own fireworks game and the city's shared New Year moment. Night over the lake,
// the skyline of the city you're in behind it. Rockets launch from the barges; a ring closes on the spot where each one
// will burst: tap the rocket (or Space) as it meets the ring. Spot on is a Perfect, near is Good, too early fizzles,
// too late is a dud. Hits in a row build a multiplier (up to ×4); gold rockets score triple; tap the drifting golden
// lantern for a bonus. It speeds up and ends in a 10-second finale. Every burst fills the whole city's Sky Meter.
// Between shows the sky keeps going on its own, with the wish lanterns other players sent up floating over the water;
// at midnight Dubai time everyone watching gets the countdown and the big show over the skyline together.
// Server: ny_start / ny_finish (supabase/migrations/20270221000000_new_year_sky_show.sql). Config: engagement.json → newYear.

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { CitySkyline } from "@/components/fly/AirportStyle";
import { canvasQuality } from "@/lib/device";
import ENG from "@/data/engagement/engagement.json";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";

const NY = ENG.newYear;
const PT = NY.points;
const rnd = () => Math.random();
const COLORS = ["#f43f5e", "#f59e0b", "#22d3ee", "#a78bfa", "#34d399", "#f472b6", "#facc15", "#60a5fa", "#ffffff"];
const MAXP = 2600, SLOTS = 14, LANTERN_SLOTS = 30, LABELS = 10;
const PERFECT_W = 0.13, EARLY_W = 0.45, LATE_W = 0.35;
const CAM: [number, number, number] = [0, 6, 26];

export type ShowMode = "hub" | "play";
export interface WishLantern { username: string; wish: string; me: boolean }
export interface ShowStats { score: number; bursts: number; perfects: number; bestCombo: number; misses: number }
interface Rocket { id: number; x: number; z: number; y0: number; apex: number; t0: number; rise: number; color: string; gold: boolean; alive: boolean; auto: boolean }
interface Bonus { x: number; y: number; vx: number; alive: boolean }
export interface ShowLive {
  t: number; mode: ShowMode; finale: boolean; rockets: Rocket[]; nextId: number; nextSpawn: number; nextBonus: number; bonus: Bonus | null;
  score: number; bursts: number; perfects: number; combo: number; bestCombo: number; misses: number;
  taps: Array<{ x: number; y: number }>; space: number; over: boolean; flash: number; flashColor: THREE.Color; flashPos: THREE.Vector3; xr: number;
}
export interface Pop { id: number; text: string; x: number; y: number; tone: "perfect" | "good" | "miss" | "bonus" }

export function freshShow(mode: ShowMode): ShowLive {
  return {
    t: 0, mode, finale: false, rockets: [], nextId: 1, nextSpawn: 0.8, nextBonus: 8 + rnd() * 4, bonus: null,
    score: 0, bursts: 0, perfects: 0, combo: 0, bestCombo: 0, misses: 0, taps: [], space: 0, over: false,
    flash: 0, flashColor: new THREE.Color("#ffffff"), flashPos: new THREE.Vector3(0, 15, 0), xr: 6,
  };
}
export const statsOf = (s: ShowLive): ShowStats => ({ score: s.score, bursts: s.bursts, perfects: s.perfects, bestCombo: s.bestCombo, misses: s.misses });
export const multOf = (combo: number) => Math.min(PT.maxMult, 1 + Math.floor(combo / PT.comboStep));

// ---------------------------------------------------------------- sound: a little synthesised boom per burst
let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
export function boom(big = false) {
  try {
    if (typeof window === "undefined") return;
    if (!ctx) { const A = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; if (!A) return; ctx = new A(); }
    if (ctx.state === "suspended") void ctx.resume();
    if (!noise) { noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1; }
    const src = ctx.createBufferSource(); src.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = big ? 900 : 1600;
    const g = ctx.createGain(); const now = ctx.currentTime;
    g.gain.setValueAtTime(big ? 0.55 : 0.32, now); g.gain.exponentialRampToValueAtTime(0.001, now + (big ? 1.2 : 0.6));
    src.connect(f).connect(g).connect(ctx.destination); src.start(now); src.stop(now + 1.3);
  } catch { /* sound is a nicety */ }
}

// ---------------------------------------------------------------- sparks: one pooled point cloud for every burst and trail
function dotTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d")!; const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.3, "rgba(255,255,255,0.8)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
class Sparks {
  pos = new Float32Array(MAXP * 3); vel = new Float32Array(MAXP * 3); col = new Float32Array(MAXP * 3); base = new Float32Array(MAXP * 3);
  life = new Float32Array(MAXP); max = new Float32Array(MAXP); drag = new Float32Array(MAXP); grav = new Float32Array(MAXP); next = 0;
  geo = new THREE.BufferGeometry();
  constructor() {
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20, -40), 400);
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, c: THREE.Color, life: number, drag = 1.6, grav = 4) {
    const i = this.next; this.next = (this.next + 1) % MAXP; const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z; this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.base[k] = c.r; this.base[k + 1] = c.g; this.base[k + 2] = c.b; this.life[i] = life; this.max[i] = life; this.drag[i] = drag; this.grav[i] = grav;
  }
  burst(x: number, y: number, z: number, color: string, kind: "peony" | "ring" | "willow" | "fizzle", scale = 1) {
    const c = new THREE.Color(color), w = new THREE.Color("#ffffff"), n = kind === "fizzle" ? 18 : Math.round((kind === "willow" ? 110 : 90) * scale);
    const sp = (kind === "fizzle" ? 2 : kind === "willow" ? 7 : 9) * scale;
    const tilt = rnd() * Math.PI;
    for (let j = 0; j < n; j++) {
      let dx: number, dy: number, dz: number;
      if (kind === "ring") { const a = (j / n) * Math.PI * 2; dx = Math.cos(a); dy = Math.sin(a) * Math.cos(tilt); dz = Math.sin(a) * Math.sin(tilt); }
      else { const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u); dx = r * Math.cos(th); dy = u; dz = r * Math.sin(th); }
      const s = sp * (kind === "ring" ? 1 : 0.75 + rnd() * 0.25);
      const cc = j % 7 === 0 ? w : c;
      this.emit(x, y, z, dx * s, dy * s, dz * s, cc, kind === "willow" ? 2.6 + rnd() : kind === "fizzle" ? 0.5 : 1.5 + rnd() * 0.5, kind === "willow" ? 1.1 : 1.7, kind === "willow" ? 3 : 4.5);
    }
  }
  step(dt: number) {
    for (let i = 0; i < MAXP; i++) {
      const k = i * 3;
      if (this.life[i] <= 0) { this.col[k] = this.col[k + 1] = this.col[k + 2] = 0; continue; }
      this.life[i] -= dt;
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[k] *= d; this.vel[k + 1] = this.vel[k + 1] * d - this.grav[i] * dt; this.vel[k + 2] *= d;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      const f = Math.max(0, this.life[i] / this.max[i]), b = f * f * (0.75 + 0.25 * Math.sin(i + this.life[i] * 30));
      this.col[k] = this.base[k] * b; this.col[k + 1] = this.base[k + 1] * b; this.col[k + 2] = this.base[k + 2] * b;
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.color.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- the city at night
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967295; };

function Stars() {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry(), p = new Float32Array(500 * 3);
    for (let i = 0; i < 500; i++) { const a = hash("a" + i) * Math.PI - Math.PI / 2, e = 0.08 + hash("e" + i) * 1.3, r = 380; p[i * 3] = Math.sin(a) * Math.cos(e) * r; p[i * 3 + 1] = Math.sin(e) * r; p[i * 3 + 2] = -Math.cos(a) * Math.cos(e) * r; }
    g.setAttribute("position", new THREE.BufferAttribute(p, 3)); return g;
  }, []);
  return <points geometry={geo}><pointsMaterial size={1.4} color="#e0e7ff" sizeAttenuation={false} transparent opacity={0.8} /></points>;
}

/** The Burj's LED skin: a glowing sleeve over its setbacks that pulses, and dances in colour for the finale. */
function BurjLights({ live }: { live: React.RefObject<ShowLive> }) {
  const mats = useRef<THREE.MeshBasicMaterial[]>([]);
  const c = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const s = live.current; if (!s) return;
    mats.current.forEach((m, i) => {
      if (!m) return;
      if (s.finale) { c.setHSL(((s.t * 0.4 + i * 0.08) % 1), 0.9, 0.55); m.opacity = 0.55 + 0.35 * Math.sin(s.t * 8 + i); }
      else { c.set("#93c5fd"); m.opacity = 0.16 + 0.1 * Math.sin(s.t * 1.5 - i * 0.6); }
      m.color.copy(c);
    });
  });
  return (
    <group position={[0, 0, -170]}>
      {Array.from({ length: 9 }, (_, i) => (
        <mesh key={i} position={[0, 7 + i * 13, 0]}>
          <cylinderGeometry args={[11.4 - i * 1.15, 12.4 - i * 1.15, 13.6, 6, 1, true]} />
          <meshBasicMaterial ref={(m) => { if (m) mats.current[i] = m; }} transparent opacity={0.2} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}

function Lanterns({ list, labels }: { list: WishLantern[]; labels: boolean }) {
  const refs = useRef<Array<THREE.Group | null>>([]);
  const icon = (w: string) => NY.wishes.find((x) => x.id === w)?.icon ?? "✨";
  const spots = useMemo(() => list.slice(0, LANTERN_SLOTS).map((l) => {
    const h = hash(l.username), h2 = hash(l.username + "z");
    return { x: (h - 0.5) * 34, z: -12 - h2 * 26, y: 9 + hash(l.username + "y") * 16, ph: h * 10 };
  }), [list]);
  useFrame(({ clock: c }) => {
    const t = c.elapsedTime;
    spots.forEach((p, i) => { const g = refs.current[i]; if (g) g.position.set(p.x + Math.sin(t * 0.13 + p.ph) * 1.5, p.y + Math.sin(t * 0.4 + p.ph) * 0.9, p.z); });
  });
  return (
    <>
      {spots.map((p, i) => (
        <group key={i} ref={(g) => { refs.current[i] = g; }} position={[p.x, p.y, p.z]}>
          <mesh><cylinderGeometry args={[0.32, 0.42, 0.7, 10]} /><meshBasicMaterial color={list[i].me ? "#fde047" : "#fb923c"} /></mesh>
          <mesh scale={2.4}><sphereGeometry args={[0.4, 10, 8]} /><meshBasicMaterial color="#f97316" transparent opacity={0.16} blending={THREE.AdditiveBlending} depthWrite={false} /></mesh>
          {i < LABELS && (
            <Html center position={[0, 0.9, 0]} distanceFactor={22} zIndexRange={[20, 0]} style={{ pointerEvents: "none", display: labels ? "block" : "none" }}>
              <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-black ${list[i].me ? "bg-amber-300 text-zinc-950" : "bg-black/60 text-white"}`}>{icon(list[i].wish)} @{list[i].username}</span>
            </Html>
          )}
        </group>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- the scene and the game loop
function Scene({ live, city, lanterns, onPop, onBurst }: {
  live: React.RefObject<ShowLive>; city: "dxb" | "auh" | "doh"; lanterns: WishLantern[];
  onPop: React.RefObject<(p: Omit<Pop, "id">) => void>; onBurst: React.RefObject<(n: number) => void>;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const sparks = useMemo(() => new Sparks(), []);
  const tex = useMemo(() => dotTexture(), []);
  const heads = useRef<Array<THREE.Mesh | null>>([]);
  const rings = useRef<Array<THREE.Mesh | null>>([]);
  const bonusRef = useRef<THREE.Group>(null);
  const flash = useRef<THREE.PointLight>(null);
  const v = useMemo(() => new THREE.Vector3(), []);
  const look = useMemo(() => new THREE.Vector3(0, 19, 0), []);
  const [mode, setMode] = useState<ShowMode>("hub");
  useEffect(() => { scene.background = new THREE.Color("#070b1f"); scene.fog = new THREE.Fog("#0b1030", 120, 420); }, [scene]);

  useFrame((_, raw) => {
    const s = live.current, dt = Math.min(raw, 0.05);
    if (!s) return;
    if (s.mode !== mode) setMode(s.mode);
    s.t += dt;
    // Narrow screens see less sky sideways: keep the game's rockets on screen.
    s.xr = Math.min(9, 26 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect * 0.78);
    const play = s.mode === "play";
    const end = NY.seconds;
    // Between shows the camera looks up into the city's fireworks; for the game it settles on the barges' sky.
    look.y += ((play ? 13 : 20) - look.y) * Math.min(1, dt * 2);
    camera.lookAt(look);

    // Launches: the game's paced rockets, or the city's own show between games (much more of it at midnight).
    if (s.t >= s.nextSpawn && !(play && s.t >= end)) {
      if (play) {
        const f = Math.min(1, s.t / (end - 10)), fin = s.t >= end - 10;
        const n = fin && rnd() < 0.45 ? 2 : 1;
        for (let k = 0; k < n; k++) {
          const gold = rnd() < 0.12;
          s.rockets.push({ id: s.nextId++, x: (rnd() * 2 - 1) * s.xr, z: (rnd() - 0.5) * 3, y0: 0, apex: 11 + rnd() * 9, t0: s.t + k * 0.25, rise: 1.6 - f * 0.4, color: gold ? "#fde047" : COLORS[Math.floor(rnd() * (COLORS.length - 1))], gold, alive: true, auto: false });
        }
        s.nextSpawn = s.t + (fin ? 0.42 : 1.15 - f * 0.6);
      } else {
        const big = s.finale;
        for (let k = 0; k < (big ? 3 : rnd() < 0.35 ? 2 : 1); k++) {
          s.rockets.push({ id: s.nextId++, x: (rnd() * 2 - 1) * (big ? 26 : 15), z: -12 - rnd() * (big ? 50 : 28), y0: 0, apex: 20 + rnd() * (big ? 34 : 20), t0: s.t + k * 0.15, rise: 1.4 + rnd() * 0.5, color: COLORS[Math.floor(rnd() * COLORS.length)], gold: rnd() < 0.15, alive: true, auto: true });
        }
        s.nextSpawn = s.t + (big ? 0.2 + rnd() * 0.2 : 0.45 + rnd() * 0.6);
      }
    }
    // The golden bonus lantern drifting across mid-game.
    if (play && !s.bonus && s.t >= s.nextBonus && s.t < end - 4) { const dir = rnd() < 0.5 ? 1 : -1; s.bonus = { x: -dir * (s.xr + 2), y: 15 + rnd() * 4, vx: dir * (2 * s.xr + 4) / 6, alive: true }; s.nextBonus = s.t + 10 + rnd() * 5; }
    if (s.bonus) { s.bonus.x += s.bonus.vx * dt; if (Math.abs(s.bonus.x) > s.xr + 3) s.bonus = null; }

    const burstAt = (r: Rocket, y: number, scale: number) => {
      sparks.burst(r.x, y, r.z, r.color, r.gold ? "willow" : rnd() < 0.3 ? "ring" : "peony", scale);
      s.flash = 1; s.flashColor.set(r.color); s.flashPos.set(r.x, y, r.z);
    };
    const hit = (r: Rocket) => {
      const d = s.t - (r.t0 + r.rise);
      const y = r.y0 + (r.apex - r.y0) * Math.min(1, Math.max(0, (s.t - r.t0) / r.rise));
      v.set(r.x, y, r.z).project(camera);
      const sx = (v.x + 1) / 2 * size.width, sy = (1 - v.y) / 2 * size.height;
      r.alive = false;
      if (d < -EARLY_W) {
        sparks.burst(r.x, y, r.z, "#94a3b8", "fizzle"); s.combo = 0; s.misses++;
        onPop.current({ text: "Too early", x: sx, y: sy, tone: "miss" });
        return;
      }
      const perfect = Math.abs(d) <= PERFECT_W, m = multOf(s.combo);
      const pts = (perfect ? PT.perfect : PT.good) * (r.gold ? PT.goldX : 1) * m;
      s.score += pts; s.bursts++; s.combo++; s.bestCombo = Math.max(s.bestCombo, s.combo); if (perfect) s.perfects++;
      burstAt(r, y, perfect ? 1.35 : 1); boom(perfect || r.gold);
      onPop.current({ text: `${perfect ? "Perfect!" : "Good"} +${pts}${m > 1 ? ` ×${m}` : ""}`, x: sx, y: sy, tone: perfect ? "perfect" : "good" });
      onBurst.current(s.bursts);
    };

    // Taps: the rocket nearest the finger on screen, or the bonus lantern.
    if (play) {
      for (const tp of s.taps) {
        let best: Rocket | null = null, bd = 85;
        for (const r of s.rockets) {
          if (!r.alive || r.auto || s.t < r.t0) continue;
          const y = r.y0 + (r.apex - r.y0) * Math.min(1, (s.t - r.t0) / r.rise);
          v.set(r.x, y, r.z).project(camera);
          const dd = Math.hypot((v.x - tp.x) * size.width / 2, (v.y - tp.y) * size.height / 2);
          if (dd < bd) { bd = dd; best = r; }
        }
        if (s.bonus?.alive) {
          v.set(s.bonus.x, s.bonus.y, 0).project(camera);
          const dd = Math.hypot((v.x - tp.x) * size.width / 2, (v.y - tp.y) * size.height / 2);
          if (dd < Math.min(bd, 85)) {
            const m = multOf(s.combo), pts = PT.lantern * m; s.score += pts; s.bonus.alive = false;
            sparks.burst(s.bonus.x, s.bonus.y, 0, "#fde047", "ring", 0.7); boom(false);
            onPop.current({ text: `Lantern +${pts}`, x: (v.x + 1) / 2 * size.width, y: (1 - v.y) / 2 * size.height, tone: "bonus" });
            s.bonus = null; best = null;
            continue;
          }
        }
        if (best) hit(best);
      }
      // Space: the rocket closest to its burst point.
      for (; s.space > 0; s.space--) {
        let best: Rocket | null = null, bd = Infinity;
        for (const r of s.rockets) { if (!r.alive || r.auto || s.t < r.t0) continue; const d = Math.abs(s.t - (r.t0 + r.rise)); if (d < bd) { bd = d; best = r; } }
        if (best) hit(best);
      }
    }
    s.taps.length = 0; s.space = 0;

    // Rockets rise; auto ones burst at the top, the game's go dud if nobody taps them in time.
    for (const r of s.rockets) {
      if (!r.alive || s.t < r.t0) continue;
      const p = Math.min(1, (s.t - r.t0) / r.rise), y = r.y0 + (r.apex - r.y0) * (1 - (1 - p) * (1 - p));
      if (rnd() < 0.7) sparks.emit(r.x + (rnd() - 0.5) * 0.1, y - 0.2, r.z, (rnd() - 0.5) * 0.6, -1.5, (rnd() - 0.5) * 0.6, new THREE.Color(r.gold ? "#fde68a" : "#fdba74"), 0.45, 2, 1);
      if (r.auto && p >= 1) { r.alive = false; burstAt(r, r.apex, s.finale ? 1.4 : 1.1); if (s.mode === "hub" && rnd() < 0.5) boom(s.finale); }
      else if (!r.auto && s.t > r.t0 + r.rise + LATE_W) {
        r.alive = false; s.combo = 0; s.misses++;
        sparks.burst(r.x, r.apex, r.z, "#64748b", "fizzle");
        v.set(r.x, r.apex, r.z).project(camera);
        onPop.current({ text: "Missed", x: (v.x + 1) / 2 * size.width, y: (1 - v.y) / 2 * size.height, tone: "miss" });
      }
    }
    s.rockets = s.rockets.filter((r) => r.alive);
    if (play && s.t >= end && !s.rockets.some((r) => !r.auto)) s.over = true;

    // Draw: heads and the closing rings of the game's rockets, the bonus lantern, the flash lighting up the water.
    const shown = s.rockets.filter((r) => s.t >= r.t0).slice(0, SLOTS);
    for (let i = 0; i < SLOTS; i++) {
      const h = heads.current[i], g = rings.current[i], r = shown[i];
      if (!h || !g) continue;
      if (!r) { h.visible = false; g.visible = false; continue; }
      const p = Math.min(1, (s.t - r.t0) / r.rise), y = r.y0 + (r.apex - r.y0) * (1 - (1 - p) * (1 - p));
      h.visible = true; h.position.set(r.x, y, r.z); h.scale.setScalar(r.auto ? 0.8 : r.gold ? 1.5 : 1.15);
      (h.material as THREE.MeshBasicMaterial).color.set(r.gold ? "#fde047" : "#fff7ed");
      if (r.auto) { g.visible = false; continue; }
      const left = r.t0 + r.rise - s.t, k = Math.max(0, left / r.rise);
      g.visible = true; g.position.set(r.x, r.apex, r.z); g.quaternion.copy(camera.quaternion); g.scale.setScalar(0.75 + 2.6 * k);
      const m = g.material as THREE.MeshBasicMaterial;
      m.color.set(Math.abs(left) <= PERFECT_W ? "#4ade80" : r.gold ? "#fde047" : r.color); m.opacity = 0.35 + 0.6 * (1 - k);
    }
    if (bonusRef.current) { bonusRef.current.visible = !!s.bonus?.alive; if (s.bonus) bonusRef.current.position.set(s.bonus.x, s.bonus.y + Math.sin(s.t * 3) * 0.3, 0); }
    if (flash.current) { s.flash = Math.max(0, s.flash - dt * 2.2); flash.current.intensity = s.flash * 9; flash.current.color.copy(s.flashColor); flash.current.position.copy(s.flashPos); }
    sparks.step(dt);
  });

  return (
    <>
      <hemisphereLight args={["#3b4a8a", "#05070f", 0.55]} />
      <directionalLight position={[-40, 60, 30]} intensity={0.35} color="#c7d2fe" />
      <pointLight ref={flash} distance={160} decay={0} intensity={0} />
      <Stars />
      <CitySkyline style={city} at={[0, 0, -170]} />
      {city === "dxb" && <BurjLights live={live} />}
      {/* The lake, the promenade you watch from and its railing. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -40]}><planeGeometry args={[520, 100]} /><meshStandardMaterial color="#1d3a7a" emissive="#0a1f55" emissiveIntensity={0.6} metalness={0.25} roughness={0.3} /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.6, 18]}><planeGeometry args={[200, 20]} /><meshStandardMaterial color="#5b5566" roughness={0.9} /></mesh>
      <mesh position={[0, 1.15, 8.5]}><boxGeometry args={[200, 0.08, 0.08]} /><meshStandardMaterial color="#cbd5e1" metalness={0.8} roughness={0.3} /></mesh>
      {/* Barges the game's rockets launch from. */}
      {[-6, 0, 6].map((x) => <mesh key={x} position={[x, 0.15, 0]}><boxGeometry args={[3.2, 0.3, 1.6]} /><meshStandardMaterial color="#1e293b" /></mesh>)}
      <points geometry={sparks.geo} frustumCulled={false}>
        <pointsMaterial map={tex} size={0.8} sizeAttenuation vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </points>
      {Array.from({ length: SLOTS }, (_, i) => (
        <group key={i}>
          <mesh ref={(m) => { heads.current[i] = m; }} visible={false}><sphereGeometry args={[0.2, 10, 8]} /><meshBasicMaterial color="#fff7ed" /></mesh>
          <mesh ref={(m) => { rings.current[i] = m; }} visible={false}><ringGeometry args={[0.85, 1, 40]} /><meshBasicMaterial transparent depthWrite={false} side={THREE.DoubleSide} /></mesh>
        </group>
      ))}
      <group ref={bonusRef} visible={false}>
        <mesh><cylinderGeometry args={[0.45, 0.6, 0.95, 12]} /><meshBasicMaterial color="#fde047" /></mesh>
        <mesh scale={3}><sphereGeometry args={[0.45, 12, 10]} /><meshBasicMaterial color="#facc15" transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} /></mesh>
      </group>
      <Lanterns list={lanterns} labels={mode === "hub"} />
    </>
  );
}

/** The canvas: the night sky over the city, the game when mode is "play". Taps go to the live state. */
export function SkyCanvas({ live, city, lanterns, onPop, onBurst }: {
  live: React.RefObject<ShowLive>; city: "dxb" | "auh" | "doh"; lanterns: WishLantern[];
  onPop: React.RefObject<(p: Omit<Pop, "id">) => void>; onBurst: React.RefObject<(n: number) => void>;
}) {
  const quality = useMemo(() => canvasQuality(), []);
  const wrap = useRef<HTMLDivElement>(null);
  return (
    <div ref={wrap} className="absolute inset-0"
      onPointerDown={(e) => {
        const s = live.current, el = wrap.current; if (!s || !el || s.mode !== "play") return;
        const b = el.getBoundingClientRect();
        s.taps.push({ x: ((e.clientX - b.left) / b.width) * 2 - 1, y: -(((e.clientY - b.top) / b.height) * 2 - 1) });
      }}>
      <Canvas frameloop="demand" dpr={quality.dpr} camera={{ position: CAM, fov: 55, near: 0.1, far: 900 }} gl={{ powerPreference: quality.powerPreference, antialias: true }}><AdaptiveFrames idle={60} />
        <Scene live={live} city={city} lanterns={lanterns} onPop={onPop} onBurst={onBurst} />
      </Canvas>
    </div>
  );
}
