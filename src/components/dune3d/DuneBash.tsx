"use client";
/* eslint-disable react-hooks/immutability -- the frame loop drives the buggy, as in every scene here */

// Dune Bash: a 3D desert drive, side on (Dubai Life's own). Hold GAS to climb the dunes and BRAKE to slow or reverse;
// in the air, GAS tips the nose up and BRAKE tips it down. Reach the camp flag before the fuel runs out, grab the gold
// on the way (stars: how much of it you got) and fuel cans to keep going. A hard landing is a repair bill; land on
// your roof and the run is over unless you pay to be tow-trucked back onto your wheels. Each level (made from its
// number) is longer with bigger dunes. The money is the level game's (src/lib/levelGames.ts, LevelShell).

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { canvasQuality } from "@/lib/device";
import { useMoney } from "@/lib/money";
import { LG } from "@/lib/levelGames";
import { LevelShell, type PlayProps } from "@/components/levelgames/LevelShell";
import type { Tone } from "@/components/levelgames/LevelUI";
import { gameAudio } from "@/utils/gameAudio";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";

const G = LG.games.dune;
const TONE: Tone = { panel: "from-orange-700 to-stone-950", accent: "bg-orange-400", accentText: "text-orange-950", node: "bg-orange-600 text-white" };
export const DUNE_AREAS = ["Al Qudra", "Big Red", "Al Awir", "Fossil Rock", "Hatta", "Liwa", "Al Wathba", "Sealine"];

// ---------------------------------------------------------------- the level

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export interface DuneLevel { level: number; length: number; fuel: number; waves: Array<[number, number, number]>; coins: number[]; cans: number[]; area: string }
export function duneLevel(level: number): DuneLevel {
  const n = Math.max(1, Math.floor(level)), r = rng(n * 6151 + 29);
  const length = Math.min(1400, 260 + n * 35);
  const amp = 1 + Math.min(2.2, n * 0.09);
  const waves: Array<[number, number, number]> = [
    [2.6 * amp, 0.045 + r() * 0.01, r() * 6], [1.3 * amp, 0.11 + r() * 0.03, r() * 6], [0.5 * amp, 0.27 + r() * 0.06, r() * 6], [5 * Math.min(1.6, amp), 0.012, r() * 6],
  ];
  const coins: number[] = [];
  for (let x = 30; x < length - 10; x += 11 + r() * 9) { const k = 1 + Math.floor(r() * 3); for (let i = 0; i < k; i++) coins.push(x + i * 1.6); }
  const cans: number[] = [];
  for (let x = 120 + r() * 40; x < length - 40; x += 140 + r() * 70) cans.push(x);
  return { level: n, length, fuel: 26 + Math.min(14, n * 0.5), waves, coins, cans, area: DUNE_AREAS[Math.floor((n - 1) / 20) % DUNE_AREAS.length] };
}
const heightAt = (L: DuneLevel, x: number) => {
  // Flat sand at the start, then dunes building up.
  const ramp = Math.min(1, Math.max(0, (x - 12) / 40));
  let h = 0;
  for (const [a, f, p] of L.waves) h += a * Math.sin(x * f + p);
  return h * ramp;
};
const slopeAt = (L: DuneLevel, x: number) => (heightAt(L, x + 0.05) - heightAt(L, x - 0.05)) / 0.1;
/** Stars by the gold you picked up: 80%+ ⭐⭐⭐, half ⭐⭐, else ⭐. */
const duneStars = (got: number, all: number) => (got >= all * 0.8 ? 3 : got >= all * 0.5 ? 2 : 1);

// ---------------------------------------------------------------- the buggy (two wheels joined by a rod; Verlet)

const WR = 0.45, BASE = 2.3, GRAV = 22, ACCEL = 34, MAXV = 24;
interface Wheel { x: number; y: number; px: number; py: number; ground: boolean }
interface Live {
  a: Wheel; b: Wheel; t: number; gas: boolean; brake: boolean; nitro: number; nitroOn: number;
  fuel: number; maxFuel: number; got: Set<number>; cans: Set<number>; air: number; bangs: number; over: "" | "flip" | "fuel" | "win"; spin: number; best: number;
}
const startWheels = (L: DuneLevel, x = 4): [Wheel, Wheel] => {
  const ya = heightAt(L, x) + WR, yb = heightAt(L, x + BASE) + WR;
  return [{ x, y: ya, px: x, py: ya, ground: true }, { x: x + BASE, y: yb, px: x + BASE, py: yb, ground: true }];
};

function step(s: Live, L: DuneLevel, dt: number) {
  const ang = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x);
  const anyGround = s.a.ground || s.b.ground;
  for (const w of [s.a, s.b]) {
    let vx = (w.x - w.px) / dt, vy = (w.y - w.py) / dt;
    vy -= GRAV * dt;
    if (w.ground && s.fuel > 0) {
      const t = slopeAt(L, w.x), tl = Math.hypot(1, t), tx = 1 / tl, ty = t / tl;
      const push = (s.gas ? ACCEL : 0) - (s.brake ? ACCEL * 0.8 : 0) + (s.nitroOn > s.t ? ACCEL * 1.4 : 0);
      vx += tx * push * dt * 0.5; vy += ty * push * dt * 0.5;
    }
    const sp = Math.hypot(vx, vy), cap = s.nitroOn > s.t ? MAXV * 1.35 : MAXV;
    if (sp > cap) { vx *= cap / sp; vy *= cap / sp; }
    vx *= 0.999;
    w.px = w.x; w.py = w.y; w.x += vx * dt; w.y += vy * dt;
  }
  // In the air: gas tips the nose up, brake tips it down.
  if (!anyGround && (s.gas || s.brake)) {
    const turn = (s.gas ? 1 : -1) * 3.2 * dt * dt, cx = (s.a.x + s.b.x) / 2, cy = (s.a.y + s.b.y) / 2;
    for (const w of [s.a, s.b]) { const dx = w.x - cx, dy = w.y - cy; w.x = cx + dx * Math.cos(turn) - dy * Math.sin(turn); w.y = cy + dx * Math.sin(turn) + dy * Math.cos(turn); }
  }
  // The rod between the wheels.
  for (let i = 0; i < 3; i++) {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, d = Math.hypot(dx, dy) || 1e-3, k = (d - BASE) / d / 2;
    s.a.x += dx * k; s.a.y += dy * k; s.b.x -= dx * k; s.b.y -= dy * k;
  }
  // The sand.
  for (const w of [s.a, s.b]) {
    const h = heightAt(L, w.x) + WR;
    const was = w.ground;
    w.ground = w.y <= h + 0.02;
    if (w.y < h) {
      const vy = (w.y - w.py) / dt;
      if (!was && s.air > 0.35 && vy < -13) { s.bangs++; s.air = 0; }
      w.y = h;
      // Lose the speed into the sand, keep it along the sand.
      const t = slopeAt(L, w.x), tl = Math.hypot(1, t), tx = 1 / tl, ty = t / tl;
      const vx2 = (w.x - w.px) / dt, vy2 = (w.y - w.py) / dt, along = vx2 * tx + vy2 * ty;
      w.px = w.x - along * tx * dt * 0.985; w.py = w.y - along * ty * dt * 0.985;
    }
  }
  s.air = s.a.ground || s.b.ground ? 0 : s.air + dt;
  s.fuel = Math.max(0, s.fuel - dt * (s.gas || s.brake ? 1 : 0.15));
  // On your roof?
  const up = Math.cos(ang);
  const cx = (s.a.x + s.b.x) / 2, cy = (s.a.y + s.b.y) / 2;
  const roofX = cx - Math.sin(ang) * 0.9, roofY = cy + Math.cos(ang) * 0.9;
  if (up < -0.2 && roofY < heightAt(L, roofX) + 0.15) s.over = "flip";
}

// ---------------------------------------------------------------- what you see

function Sand({ L }: { L: DuneLevel }) {
  const geo = useMemo(() => {
    const xs: number[] = [];
    for (let x = -20; x <= L.length + 60; x += 0.6) xs.push(x);
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const c1 = new THREE.Color("#f4c27a"), c2 = new THREE.Color("#e8a85c"), c3 = new THREE.Color("#c98a45");
    xs.forEach((x, i) => {
      const h = heightAt(L, x);
      // top: back edge, front edge; then the front wall down
      pos.push(x, h - 0.4, -5, x, h, 2.4, x, -80, 2.4);
      const c = i % 7 < 3 ? c1 : c2;
      col.push(c.r * 0.9, c.g * 0.9, c.b * 0.9, c.r, c.g, c.b, c3.r * 0.7, c3.g * 0.7, c3.b * 0.7);
      if (i) { const o = i * 3, p = o - 3; idx.push(p, p + 1, o, o, p + 1, o + 1, p + 1, p + 2, o + 1, o + 1, p + 2, o + 2); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }, [L]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh geometry={geo}><meshStandardMaterial vertexColors roughness={1} side={THREE.DoubleSide} /></mesh>;
}

function Buggy({ wheels }: { wheels: React.RefObject<[THREE.Group | null, THREE.Group | null]> }) {
  void wheels;
  return (
    <group>
      <mesh position={[0, 0.25, 0]}><boxGeometry args={[2.7, 0.35, 1.3]} /><meshStandardMaterial color="#dc2626" metalness={0.4} roughness={0.4} /></mesh>
      <mesh position={[-0.2, 0.62, 0]}><boxGeometry args={[1.2, 0.4, 1.1]} /><meshStandardMaterial color="#0f172a" metalness={0.5} roughness={0.2} /></mesh>
      {/* The roll cage */}
      {[[-0.75, 0.55], [0.35, 0.55]].map(([x, z], i) => <group key={i}>{[-1, 1].map((sz) => <mesh key={sz} position={[x, 0.85, sz * z]}><cylinderGeometry args={[0.04, 0.04, 0.8, 6]} /><meshStandardMaterial color="#111827" /></mesh>)}</group>)}
      <mesh position={[-0.2, 1.25, 0]}><boxGeometry args={[1.2, 0.06, 1.2]} /><meshStandardMaterial color="#111827" /></mesh>
      <mesh position={[1.36, 0.3, 0]}><boxGeometry args={[0.05, 0.14, 1]} /><meshStandardMaterial color="#fef9c3" emissive="#fde047" emissiveIntensity={1} /></mesh>
      <mesh position={[-1.25, 0.65, 0]} rotation={[0, 0, 0.3]}><boxGeometry args={[0.3, 0.05, 1.2]} /><meshStandardMaterial color="#111827" /></mesh>
    </group>
  );
}
function WheelMesh() {
  return (
    <group>
      <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[WR, WR, 0.5, 18]} /><meshStandardMaterial color="#1f2937" roughness={0.9} /></mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.26]}><cylinderGeometry args={[WR * 0.5, WR * 0.5, 0.02, 12]} /><meshStandardMaterial color="#9ca3af" metalness={0.7} /></mesh>
      <mesh position={[0, WR * 0.3, 0.27]}><boxGeometry args={[0.08, WR * 0.5, 0.02]} /><meshStandardMaterial color="#e5e7eb" /></mesh>
    </group>
  );
}

function Scene({ L, live, onTick }: { L: DuneLevel; live: React.RefObject<Live>; onTick: () => void }) {
  const body = useRef<THREE.Group>(null), wa = useRef<THREE.Group>(null), wb = useRef<THREE.Group>(null);
  const coinRefs = useRef<Record<number, THREE.Group | null>>({}), canRefs = useRef<Record<number, THREE.Group | null>>({});
  const cam = useRef({ x: 0, y: 3 });
  const wheels = useRef<[THREE.Group | null, THREE.Group | null]>([null, null]);
  useFrame((st, raw) => {
    const s = live.current, dt = Math.min(raw, 0.05);
    if (!s.over) {
      const n = 4;
      for (let i = 0; i < n; i++) { s.t += dt / n; step(s, L, dt / n); if (s.over) break; }
      const cx = (s.a.x + s.b.x) / 2, cy = (s.a.y + s.b.y) / 2;
      L.coins.forEach((x, i) => { if (!s.got.has(i) && Math.abs(x - cx) < 1.3 && Math.abs(heightAt(L, x) + 1.4 - cy) < 1.8) { s.got.add(i); gameAudio.playCoinSound(); } });
      L.cans.forEach((x, i) => { if (!s.cans.has(i) && Math.abs(x - cx) < 1.4) { s.cans.add(i); s.fuel = Math.min(s.maxFuel, s.fuel + s.maxFuel * 0.45); gameAudio.sfx("chime"); } });
      s.best = Math.max(s.best, cx);
      if (cx >= L.length) s.over = "win";
      else if (s.fuel <= 0 && Math.hypot(s.b.x - s.b.px, s.b.y - s.b.py) / (dt / n) < 0.4 && (s.a.ground || s.b.ground)) s.over = "fuel";
      s.spin += ((s.b.x - s.b.px) / (dt / n)) * dt / WR;
    }
    const ang = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x), cx = (s.a.x + s.b.x) / 2, cy = (s.a.y + s.b.y) / 2;
    if (body.current) { body.current.position.set(cx - Math.sin(ang) * 0.35, cy + Math.cos(ang) * 0.35, 0); body.current.rotation.z = ang; }
    if (wa.current) { wa.current.position.set(s.a.x, s.a.y, 0); wa.current.rotation.z = -s.spin; }
    if (wb.current) { wb.current.position.set(s.b.x, s.b.y, 0); wb.current.rotation.z = -s.spin; }
    // Far enough back to see the dunes coming on a narrow phone; the buggy sits in the left third.
    const cm = st.camera as THREE.PerspectiveCamera, aspect = st.size.width / Math.max(1, st.size.height);
    const tan = Math.tan(THREE.MathUtils.degToRad(cm.fov / 2)), dist = Math.min(34, Math.max(15, 9 / (tan * aspect)));
    const half = dist * tan * aspect;
    cam.current.x += (cx + half * 0.45 - cam.current.x) * Math.min(1, dt * 4);
    cam.current.y += (cy + 1 - cam.current.y) * Math.min(1, dt * 2.5);
    st.camera.position.set(cam.current.x, cam.current.y + 2, dist);
    st.camera.lookAt(cam.current.x, cam.current.y, 0);
    L.coins.forEach((_, i) => { const g = coinRefs.current[i]; if (g) { g.visible = !s.got.has(i); g.rotation.y += dt * 3; } });
    L.cans.forEach((_, i) => { const g = canRefs.current[i]; if (g) g.visible = !s.cans.has(i); });
    onTick();
  });
  const flagH = heightAt(L, L.length);
  return (
    <>
      <color attach="background" args={["#fdba74"]} />
      <fog attach="fog" args={["#fdba74", 45, 120]} />
      <hemisphereLight args={["#fff7ed", "#9a3412", 0.9]} />
      <directionalLight position={[-10, 20, 12]} intensity={1.3} />
      <mesh position={[40, 40, -60]}><sphereGeometry args={[6, 20, 14]} /><meshBasicMaterial color="#fff7ed" /></mesh>
      {/* Far dunes */}
      {Array.from({ length: 14 }, (_, i) => <mesh key={i} position={[i * 110 - 80, -6, -45]} scale={[60, 14 + (i % 3) * 5, 10]}><sphereGeometry args={[1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color={i % 2 ? "#f59e0b" : "#ea8a3c"} /></mesh>)}
      <Sand L={L} />
      {L.coins.map((x, i) => <group key={i} ref={(g) => { coinRefs.current[i] = g; }} position={[x, heightAt(L, x) + 1.4, 0]}><mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.35, 0.35, 0.08, 18]} /><meshStandardMaterial color="#facc15" emissive="#f59e0b" emissiveIntensity={0.6} metalness={0.6} roughness={0.3} /></mesh></group>)}
      {L.cans.map((x, i) => <group key={i} ref={(g) => { canRefs.current[i] = g; }} position={[x, heightAt(L, x) + 0.9, 0]}><mesh><boxGeometry args={[0.6, 0.8, 0.35]} /><meshStandardMaterial color="#16a34a" emissive="#22c55e" emissiveIntensity={0.4} /></mesh></group>)}
      {/* The camp at the finish */}
      <group position={[L.length, flagH, 0]}>
        <mesh position={[0, 2, 0]}><cylinderGeometry args={[0.07, 0.07, 4, 6]} /><meshStandardMaterial color="#e5e7eb" /></mesh>
        <mesh position={[0.7, 3.5, 0]}><boxGeometry args={[1.4, 0.9, 0.04]} /><meshStandardMaterial color="#16a34a" emissive="#16a34a" emissiveIntensity={0.4} /></mesh>
        <mesh position={[4, 1.2, -2]}><coneGeometry args={[2, 2.4, 4]} /><meshStandardMaterial color="#fef3c7" /></mesh>
        <mesh position={[7, 1, -1]}><coneGeometry args={[1.6, 2, 4]} /><meshStandardMaterial color="#fde68a" /></mesh>
      </group>
      <group ref={body}><Buggy wheels={wheels} /></group>
      <group ref={wa}><WheelMesh /></group>
      <group ref={wb}><WheelMesh /></group>
    </>
  );
}

// ---------------------------------------------------------------- playing a level

function DunePlay({ run, continues, paused, stuck, won, quit }: PlayProps) {
  const money = useMoney();
  const L = useMemo(() => duneLevel(run.level), [run.level]);
  const quality = useMemo(() => canvasQuality(), []);
  const maxFuel = L.fuel * (run.boosters.includes("bigtank") ? 1.5 : 1);
  const [init] = useState<Live>(() => { const [a, b] = startWheels(L); return { a, b, t: 0, gas: false, brake: false, nitro: run.boosters.includes("nitro") ? 3 : 0, nitroOn: 0, fuel: maxFuel, maxFuel, got: new Set(), cans: new Set(), air: 0, bangs: 0, over: "", spin: 0, best: 0 }; });
  const live = useRef<Live>(init);
  const [hud, setHud] = useState({ x: 0, fuel: 1, got: 0, bangs: 0, nitro: init.nitro });
  const last = useRef(0), seenBangs = useRef(0), reported = useRef(false);
  const insured = run.boosters.includes("rollcage");
  const cost = run.paid && !insured ? run.mistake : 0;
  const [toast, setToast] = useState<{ text: string; bad: boolean; n: number } | null>(null);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 1400); return () => clearTimeout(t); }, [toast]);
  // Paused under a sheet: the buggy waits.
  useEffect(() => { if (paused) { live.current.gas = false; live.current.brake = false; } }, [paused]);
  // A continue: refuel and back on your wheels where you were.
  useEffect(() => {
    if (!continues) return;
    const s = live.current, x = Math.max(4, (s.a.x + s.b.x) / 2 - 1);
    [s.a, s.b] = startWheels(L, x); s.fuel = Math.max(s.fuel, s.maxFuel * 0.6); s.over = ""; reported.current = false;
  }, [continues, L]);
  // Development only: the dev page's tests read and steer the game.
  useEffect(() => { (window as unknown as { __DUNE: unknown }).__DUNE = { live, L }; });
  const onTick = () => {
    const s = live.current, now = s.t;
    if (s.bangs > seenBangs.current) {
      seenBangs.current = s.bangs; gameAudio.sfx("punchHeavy");
      setToast({ text: cost ? `💥 Hard landing! Repairs −${money(cost)}` : insured ? "💥 Hard landing (roll cage)" : "💥 Hard landing!", bad: true, n: Date.now() });
      if (navigator.vibrate) navigator.vibrate(70);
    }
    if (s.over && !reported.current && !paused) {
      reported.current = true;
      if (s.over === "win") { gameAudio.sfx("win"); setTimeout(() => won(duneStars(s.got.size, L.coins.length), s.bangs), 400); }
      else { gameAudio.sfx(s.over === "flip" ? "punchHeavy" : "lose"); setToast({ text: s.over === "flip" ? "🙃 On your roof!" : "⛽ Out of fuel!", bad: true, n: Date.now() }); setTimeout(() => stuck(s.bangs), 900); }
    }
    if (now - last.current > 0.1) {
      last.current = now;
      setHud({ x: (s.a.x + s.b.x) / 2, fuel: s.fuel / s.maxFuel, got: s.got.size, bangs: s.bangs, nitro: s.nitro });
    }
  };
  useEffect(() => {
    const k = (on: boolean) => (e: KeyboardEvent) => {
      const s = live.current; if (paused) return;
      if (e.key === "ArrowRight" || e.key === "d") s.gas = on;
      if (e.key === "ArrowLeft" || e.key === "a") s.brake = on;
      if (on && e.key === " " && s.nitro > 0) { s.nitro--; s.nitroOn = s.t + 1.5; }
    };
    const d = k(true), u = k(false);
    window.addEventListener("keydown", d); window.addEventListener("keyup", u);
    return () => { window.removeEventListener("keydown", d); window.removeEventListener("keyup", u); };
  }, [paused]);
  const hold = (key: "gas" | "brake") => ({
    onPointerDown: (e: React.PointerEvent) => { e.preventDefault(); if (!paused) live.current[key] = true; },
    onPointerUp: () => { live.current[key] = false; }, onPointerLeave: () => { live.current[key] = false; }, onPointerCancel: () => { live.current[key] = false; },
  });
  const pct = Math.min(1, hud.x / L.length), stars = duneStars(hud.got, L.coins.length);
  const rewardNow = run.paid ? Math.round(run.reward * G.starsX[stars - 1] * (run.replay ? G.replayX : 1)) : 0;
  return (
    <div className="absolute inset-0">
      <Canvas frameloop="demand" dpr={quality.dpr} camera={{ fov: 50, near: 0.1, far: 200, position: [5, 5, 17] }} gl={{ powerPreference: quality.powerPreference, antialias: quality.antialias }}><AdaptiveFrames idle={60} />
        <Scene L={L} live={live} onTick={onTick} />
      </Canvas>
      <div className="absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 flex items-start gap-2 pointer-events-none">
        <div className="flex-1 max-w-md rounded-2xl bg-stone-950/75 px-3 py-2">
          <div className="flex items-center justify-between text-xs font-black"><span>🏜️ Level {run.level} · {L.area}</span><span>🪙 {hud.got}/{L.coins.length} · {"⭐".repeat(stars)}</span></div>
          <div className="mt-1.5 relative h-2.5 rounded-full bg-white/15"><div className="h-full rounded-full bg-orange-400" style={{ width: `${pct * 100}%` }} /><span className="absolute -top-1.5 -right-1 text-sm">🚩</span></div>
          <div className="mt-1.5 flex items-center gap-2 text-[11px] font-black">
            <span>⛽</span><span className="flex-1 h-2 rounded-full bg-white/15 overflow-hidden"><span className={`block h-full ${hud.fuel < 0.2 ? "bg-rose-500 animate-pulse" : "bg-emerald-400"}`} style={{ width: `${hud.fuel * 100}%` }} /></span>
          </div>
          {run.paid && <div className="mt-1 flex justify-between text-[11px] font-black"><span className="text-rose-300">{hud.bangs ? `${hud.bangs} hard landing${hud.bangs > 1 ? "s" : ""} · −${money(hud.bangs * cost)}` : "No damage 👌"}</span><span className="text-emerald-300">Finish: +{money(rewardNow)}</span></div>}
        </div>
        <button onClick={() => quit(live.current.bangs)} className="pointer-events-auto rounded-full bg-black/60 px-3 py-2 text-xs font-black">Give up</button>
      </div>
      {toast && <p key={toast.n} className={`absolute z-[80] top-[26%] inset-x-0 text-center pointer-events-none text-xl font-black drop-shadow animate-[nyPop_0.4s_ease-out] ${toast.bad ? "text-rose-200" : "text-emerald-200"}`}>{toast.text}</p>}
      <div className="absolute z-[80] inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] flex items-end justify-between gap-3">
        <button {...hold("brake")} className="w-28 h-24 rounded-3xl bg-stone-950/85 border-2 border-white/20 text-lg font-black active:scale-95 active:bg-rose-600">BRAKE</button>
        {hud.nitro > 0 && <button onPointerDown={(e) => { e.preventDefault(); const s = live.current; if (s.nitro > 0 && !paused) { s.nitro--; s.nitroOn = s.t + 1.5; gameAudio.sfx("airhorn"); setHud((h) => ({ ...h, nitro: s.nitro })); } }} className="w-16 h-16 rounded-full bg-sky-500 text-2xl font-black shadow-xl">🔥<span className="block text-[10px] -mt-1">{hud.nitro}</span></button>}
        <button {...hold("gas")} className="w-32 h-28 rounded-3xl bg-gradient-to-b from-emerald-400 to-emerald-600 text-emerald-950 text-xl font-black shadow-2xl active:scale-95">GAS</button>
      </div>
    </div>
  );
}

export function DuneBash({ onClose, demo }: { onClose: () => void; demo?: { level: number } }) {
  return (
    <LevelShell game="dune" title={G.name} icon="🏜️" tone={TONE} areas={DUNE_AREAS} demo={demo} onClose={onClose} Play={DunePlay}
      describe={(n) => { const L = duneLevel(n); return `${L.area} · ${Math.round(L.length)} m to camp · ${L.coins.length} gold · ${L.cans.length} fuel cans`; }}
      rules={["🏜️ Hold GAS to drive, BRAKE to slow down. In the air, GAS tips you back, BRAKE tips you forward.", "💥 Land hard and you pay for repairs. Land on your roof and it's over.", "⛽ Reach the camp before your fuel runs out. Grab fuel cans on the way.", "⭐⭐⭐ for 80% of the gold."]} />
  );
}
