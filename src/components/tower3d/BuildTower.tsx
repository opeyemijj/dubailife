"use client";
/* eslint-disable react-hooks/immutability -- the frame loop moves the game's live state, as in every scene here */

// Build the Burj: a 3D tower-stacking game, Dubai Life's own. A crane swings each new floor across the top of the tower;
// tap (or Space) to drop it. What hangs over the edge is sliced off and falls, so the next floor is smaller; drop it
// right on (a "perfect") and it keeps its size, and three perfects in a row grow it back a little. It speeds up as you
// rise, and the sky turns from day to dusk to night. Miss completely and the run is over. Each landmark has 5 stages
// (reach 8, 12, 16, 20, 25 floors); the server checks the run (landmark_end), pays a passed stage in game AED, keeps your
// best for the landmark's leaderboard and adds your floors to your crew's weekly build.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { CitySkyline } from "@/components/fly/AirportStyle";
import { canvasQuality } from "@/lib/device";
import { supabase } from "@/lib/supabase/client";
import { useMoney } from "@/lib/money";
import { emitGems } from "@/lib/gems";
import ENG from "@/data/engagement/engagement.json";
import { gameAudio } from "@/utils/gameAudio";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";

const CFG = ENG.landmarks;
const H = 0.55, PERFECT = 0.12, AMP = 4.6;
const rnd = () => Math.random();

export interface Landmark { city: string; cityName: string; id: string; name: string; icon: string; look: { color: string; glass: string; w: number } }
interface Block { x: number; z: number; w: number; d: number; y: number }
interface Debris { id: number; x: number; y: number; z: number; w: number; d: number; vx: number; vz: number; vy: number; rx: number; rz: number; at: number }
interface Live {
  t: number; tower: Block[]; moving: Block & { axis: "x" | "z"; phase: number; speed: number };
  debris: Debris[]; perfects: number; combo: number; over: boolean; camY: number; flash: number; nextId: number;
}

const SKY = [new THREE.Color("#7dd3fc"), new THREE.Color("#fb923c"), new THREE.Color("#1e1b4b")];
const skyAt = (floors: number) => {
  const f = Math.min(1, floors / 30);
  return f < 0.5 ? SKY[0].clone().lerp(SKY[1], f * 2) : SKY[1].clone().lerp(SKY[2], (f - 0.5) * 2);
};
const STYLE: Record<string, "dxb" | "auh" | "doh"> = { dubai: "dxb", "abu-dhabi": "auh", doha: "doh" };

function fresh(w: number): Live {
  const base: Block = { x: 0, z: 0, w, d: w, y: 0 };
  return { t: 0, tower: [base], moving: { ...base, y: H, axis: "x", phase: -Math.PI / 2, speed: 1.6 }, debris: [], perfects: 0, combo: 0, over: false, camY: 0, flash: 0, nextId: 1 };
}

function FloorMesh({ b, color, glass, top }: { b: Block; color: string; glass: string; top?: boolean }) {
  return (
    <group position={[b.x, b.y + H / 2, b.z]}>
      <mesh castShadow><boxGeometry args={[b.w, H, b.d]} /><meshStandardMaterial color={color} metalness={0.45} roughness={0.35} /></mesh>
      {/* A band of windows round each floor */}
      <mesh><boxGeometry args={[b.w + 0.02, H * 0.42, b.d + 0.02]} /><meshStandardMaterial color={glass} emissive={glass} emissiveIntensity={top ? 0.9 : 0.35} metalness={0.2} roughness={0.1} /></mesh>
    </group>
  );
}

function Scene({ live, lm, onDrop, tower, onOver }: {
  live: React.RefObject<Live>; lm: Landmark; onDrop: React.RefObject<() => void>; tower: Block[]; onOver: () => void;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const mover = useRef<THREE.Group>(null);
  const cable = useRef<THREE.Mesh>(null);
  const jib = useRef<THREE.Group>(null);
  const debrisRefs = useRef<Record<number, THREE.Group | null>>({});
  const [debris, setDebris] = useState<Debris[]>([]);
  const overSent = useRef(false);
  useEffect(() => { scene.background = skyAt(0); scene.fog = new THREE.Fog(skyAt(0), 40, 220); }, [scene]);

  useFrame((_, raw) => {
    const s = live.current, dt = Math.min(raw, 0.05);
    if (!s) return;
    s.t += dt;
    const top = s.tower[s.tower.length - 1];
    // The swinging floor.
    if (!s.over) {
      s.moving.phase += s.moving.speed * dt;
      const off = Math.sin(s.moving.phase) * AMP;
      if (s.moving.axis === "x") { s.moving.x = top.x + off; s.moving.z = top.z; } else { s.moving.z = top.z + off; s.moving.x = top.x; }
    }
    if (mover.current) {
      mover.current.visible = !s.over;
      mover.current.position.set(s.moving.x, s.moving.y + H / 2, s.moving.z);
      mover.current.scale.set(s.moving.w, 1, s.moving.d);
    }
    // The crane's jib and cable follow the floor.
    if (jib.current) jib.current.position.y = s.moving.y + 4.2;
    if (cable.current) { cable.current.position.set(s.moving.x, s.moving.y + 2.4, s.moving.z); cable.current.visible = !s.over; }
    // Falling pieces.
    for (const d of s.debris) {
      d.vy -= 18 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      const g = debrisRefs.current[d.id];
      if (g) { g.position.set(d.x, d.y, d.z); g.rotation.x += d.rx * dt; g.rotation.z += d.rz * dt; }
    }
    if (s.debris.some((d) => s.t - d.at > 3)) { s.debris = s.debris.filter((d) => s.t - d.at <= 3); setDebris([...s.debris]); }
    if (s.debris.length !== debris.length) setDebris([...s.debris]);
    // Camera: rises with the tower; at the end it pulls back to show the whole thing.
    const h = (s.tower.length - 1) * H;
    const want = s.over ? h * 0.5 : h;
    s.camY += (want - s.camY) * Math.min(1, dt * 2.5);
    const aspect = size.width / Math.max(1, size.height);
    const back = (aspect < 0.85 ? 15 : 11) + (s.over ? h * 0.9 : 0);
    const orbit = s.t * 0.08;
    camera.position.set(Math.sin(orbit) * back * 0.7 + back * 0.45, s.camY + 6 + (s.over ? h * 0.25 : 0), Math.cos(orbit) * back * 0.7 + back * 0.55);
    camera.lookAt(0, s.camY + 1.2, 0);
    const sky = skyAt(s.tower.length - 1);
    (scene.background as THREE.Color).lerp(sky, Math.min(1, dt * 2));
    if (scene.fog) (scene.fog as THREE.Fog).color.lerp(sky, Math.min(1, dt * 2));
    // Space drops too.
    if (s.over && !overSent.current) { overSent.current = true; onOver(); }
  });

  const night = Math.min(1, (tower.length - 1) / 30);
  return (
    <>
      <ambientLight intensity={0.75 - night * 0.35} />
      <directionalLight position={[10, 30, 12]} intensity={1.3 - night * 0.6} color={night > 0.6 ? "#c7d2fe" : "#fff7ed"} castShadow />
      <hemisphereLight args={["#bae6fd", "#d6c7a6", 0.4]} />
      {/* The city behind, the plaza you build on */}
      <CitySkyline style={STYLE[lm.city] ?? "dxb"} at={[0, -0.05, -120]} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} receiveShadow><circleGeometry args={[14, 40]} /><meshStandardMaterial color="#e7e5e4" /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}><ringGeometry args={[lm.look.w * 0.9, lm.look.w * 0.98, 40]} /><meshStandardMaterial color="#14b8a6" /></mesh>
      {[0, 1, 2, 3, 4, 5].map((i) => { const a = (i / 6) * Math.PI * 2; return (
        <group key={i} position={[Math.cos(a) * 9, 0, Math.sin(a) * 9]}>
          <mesh position={[0, 1.6, 0]}><cylinderGeometry args={[0.12, 0.18, 3.2, 8]} /><meshStandardMaterial color="#92400e" /></mesh>
          <mesh position={[0, 3.3, 0]}><sphereGeometry args={[0.9, 10, 8]} /><meshStandardMaterial color="#15803d" /></mesh>
        </group>
      ); })}
      {/* The tower so far */}
      {tower.map((b, i) => <FloorMesh key={i} b={b} color={i === 0 ? "#475569" : lm.look.color} glass={lm.look.glass} top={i === tower.length - 1} />)}
      {/* The floor on the crane (a unit box scaled to its size) */}
      <group ref={mover}>
        <mesh><boxGeometry args={[1, H, 1]} /><meshStandardMaterial color={lm.look.color} metalness={0.45} roughness={0.35} /></mesh>
        <mesh><boxGeometry args={[1.01, H * 0.42, 1.01]} /><meshStandardMaterial color={lm.look.glass} emissive={lm.look.glass} emissiveIntensity={1} /></mesh>
      </group>
      {/* The crane: a mast beside the tower and a jib over it */}
      <mesh position={[-7.5, 30, -2]}><boxGeometry args={[0.5, 60, 0.5]} /><meshStandardMaterial color="#facc15" /></mesh>
      <group ref={jib}>
        <mesh position={[-1.5, 0, -2]}><boxGeometry args={[13, 0.35, 0.35]} /><meshStandardMaterial color="#facc15" /></mesh>
        <mesh position={[-7.5, 0.6, -2]}><boxGeometry args={[1.2, 1.2, 1.2]} /><meshStandardMaterial color="#334155" /></mesh>
      </group>
      <mesh ref={cable}><boxGeometry args={[0.04, 3.6, 0.04]} /><meshStandardMaterial color="#1f2937" /></mesh>
      {/* The pieces that were sliced off */}
      {debris.map((d) => (
        <group key={d.id} ref={(g) => { debrisRefs.current[d.id] = g; }} position={[d.x, d.y, d.z]}>
          <mesh><boxGeometry args={[d.w, H, d.d]} /><meshStandardMaterial color={lm.look.color} /></mesh>
        </group>
      ))}
      <DropKey onDrop={onDrop} />
    </>
  );
}

function DropKey({ onDrop }: { onDrop: React.RefObject<() => void> }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); onDrop.current(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onDrop]);
  return null;
}

interface Result { floors: number; perfects: number; passed: boolean; stage: number; aed: number; best: number; newBest: boolean; cityDone: boolean; crew: boolean }

export function BuildTower({ lm, stage, best, onClose, demo }: {
  lm: Landmark; stage: number; best: number; onClose: () => void;
  /** Development only (/dev/burj): play without the server. */
  demo?: boolean;
}) {
  const money = useMoney();
  const quality = useMemo(() => canvasQuality(), []);
  const live = useRef<Live>(fresh(lm.look.w));
  const [tower, setTower] = useState<Block[]>(() => fresh(lm.look.w).tower);
  const [phase, setPhase] = useState<"ready" | "play" | "done">("ready");
  const [run, setRun] = useState<number | null>(null);
  const [hud, setHud] = useState({ floors: 0, combo: 0, perfect: false });
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [st, setSt] = useState(stage);
  const target = CFG.stages[st]?.floors ?? null;
  useEffect(() => { if (demo) (window as unknown as { __BT: unknown }).__BT = { live, drop }; });

  const start = async () => {
    setError(null);
    if (!demo) {
      const { data, error: e } = await supabase().rpc("landmark_start", { p_city: lm.city, p_landmark: lm.id });
      if (e || !data) { setError("Couldn't start. Try again."); return; }
      setRun((data as { run: number }).run);
      setSt((data as { stage: number }).stage);
    }
    live.current = fresh(lm.look.w);
    setTower(live.current.tower);
    setHud({ floors: 0, combo: 0, perfect: false });
    setResult(null);
    setPhase("play");
    gameAudio.playConfirmSound();
  };

  const drop = useRef<() => void>(() => {});
  useEffect(() => { drop.current = doDrop; });
  const doDrop = () => {
    const s = live.current;
    if (phase !== "play" || s.over) return;
    const top = s.tower[s.tower.length - 1], m = s.moving;
    const ax = m.axis, delta = ax === "x" ? m.x - top.x : m.z - top.z, sizeAx = ax === "x" ? top.w : top.d;
    let placed: Block;
    let perfect = false;
    if (Math.abs(delta) <= PERFECT) {
      perfect = true;
      s.perfects++; s.combo++;
      placed = { x: top.x, z: top.z, w: top.w, d: top.d, y: m.y };
      // Three perfects in a row: the floor grows back a little.
      if (s.combo >= 3) { placed.w = Math.min(lm.look.w, placed.w + 0.18); placed.d = Math.min(lm.look.w, placed.d + 0.18); }
      gameAudio.playCoinSound();
    } else {
      const overlap = sizeAx - Math.abs(delta);
      s.combo = 0;
      if (overlap <= 0) {
        // Missed completely: the floor falls, the run is over.
        s.debris.push({ id: s.nextId++, x: m.x, y: m.y + H / 2, z: m.z, w: m.w, d: m.d, vx: Math.sign(delta) * 2, vz: 0, vy: 0, rx: rnd() * 3, rz: rnd() * 3, at: s.t });
        s.over = true;
        gameAudio.playClickSound();
        return;
      }
      const sign = Math.sign(delta);
      if (ax === "x") {
        placed = { x: top.x + delta / 2, z: top.z, w: overlap, d: top.d, y: m.y };
        s.debris.push({ id: s.nextId++, x: placed.x + sign * (overlap / 2 + Math.abs(delta) / 2), y: m.y + H / 2, z: top.z, w: Math.abs(delta), d: top.d, vx: sign * 1.5, vz: 0, vy: 1, rx: 0, rz: -sign * 2.5, at: s.t });
      } else {
        placed = { x: top.x, z: top.z + delta / 2, w: top.w, d: overlap, y: m.y };
        s.debris.push({ id: s.nextId++, x: top.x, y: m.y + H / 2, z: placed.z + sign * (overlap / 2 + Math.abs(delta) / 2), w: top.w, d: Math.abs(delta), vx: 0, vz: sign * 1.5, vy: 1, rx: sign * 2.5, rz: 0, at: s.t });
      }
      gameAudio.playClickSound();
    }
    s.tower.push(placed);
    const floors = s.tower.length - 1;
    // The next floor: the other way across, a bit faster, starting from the side.
    s.moving = { ...placed, y: placed.y + H, axis: ax === "x" ? "z" : "x", phase: -Math.PI / 2, speed: Math.min(4.2, 1.6 + floors * 0.07) };
    setTower([...s.tower]);
    setHud({ floors, combo: s.combo, perfect });
  };

  const finish = useCallback(async () => {
    const s = live.current, floors = s.tower.length - 1;
    if (demo) {
      setResult({ floors, perfects: s.perfects, passed: target !== null && floors >= target, stage: st, aed: 0, best: Math.max(best, floors), newBest: floors > best, cityDone: false, crew: false });
      setPhase("done"); return;
    }
    const { data, error: e } = await supabase().rpc("landmark_end", { p_run: run, p_floors: floors, p_perfects: s.perfects });
    if (e) setError("Couldn't save the run.");
    const r = (data as Result) ?? { floors, perfects: s.perfects, passed: false, stage: st, aed: 0, best, newBest: false, cityDone: false, crew: false };
    setResult(r);
    setSt(r.stage);
    if (r.aed > 0) { gameAudio.playCoinSound(); emitGems(); }
    setTimeout(() => setPhase("done"), 1800);
  }, [demo, run, st, best, target]);

  return (
    <main className="fixed inset-0 z-[70] bg-sky-300 select-none touch-none text-white">
      <Canvas frameloop="demand" dpr={quality.dpr} shadows camera={{ position: [8, 7, 12], fov: 55, near: 0.1, far: 400 }} gl={{ powerPreference: quality.powerPreference, antialias: quality.antialias }}><AdaptiveFrames idle={60} />
        <Scene live={live} lm={lm} onDrop={drop} tower={tower} onOver={() => void finish()} />
      </Canvas>

      {phase === "play" && (
        <>
          {/* Tap anywhere to drop */}
          <button aria-label="Drop the floor" onPointerDown={(e) => { e.preventDefault(); drop.current(); }} className="absolute inset-0 z-[60] cursor-pointer" />
          <div className="absolute z-[80] top-[max(0.75rem,env(safe-area-inset-top))] inset-x-3 flex justify-between items-start pointer-events-none">
            <div className="rounded-2xl bg-black/55 px-4 py-2">
              <p className="text-xs font-black text-white/70">{lm.icon} {lm.name}{target ? ` · stage ${st + 1} of ${CFG.stages.length}` : ""}</p>
              <p className="text-3xl font-black tabular-nums">{hud.floors}<span className="text-base text-white/60">{target ? ` / ${target} floors` : " floors"}</span></p>
            </div>
            <div className="rounded-2xl bg-black/55 px-3 py-2 text-right">
              <p className="text-[11px] font-black text-white/70">Best {Math.max(best, hud.floors)}</p>
            </div>
          </div>
          {hud.perfect && <p key={hud.floors} className="absolute z-[80] top-1/4 inset-x-0 text-center text-4xl font-black text-amber-300 drop-shadow-lg pointer-events-none animate-bounce">Perfect!{hud.combo > 1 ? ` ×${hud.combo}` : ""}</p>}
          {hud.floors < 2 && <p className="absolute z-[80] bottom-[max(2rem,env(safe-area-inset-bottom))] inset-x-0 text-center pointer-events-none"><span className="rounded-full bg-black/60 px-4 py-2 text-sm font-black">Tap anywhere to drop the floor</span></p>}
          {target !== null && hud.floors >= target && <p className="absolute z-[80] top-1/3 inset-x-0 text-center text-2xl font-black text-emerald-300 drop-shadow pointer-events-none">Stage {st + 1} built! Keep going for your best</p>}
        </>
      )}

      {phase === "ready" && (
        <Panel>
          <p className="text-center text-5xl">{lm.icon}</p>
          <h1 className="text-center text-2xl font-black">Build {lm.name}</h1>
          <p className="text-center text-sm text-white/70">{lm.cityName} · {target ? `stage ${st + 1} of ${CFG.stages.length}: reach ${target} floors` : "all stages built: go for your best"}</p>
          <ul className="text-xs text-white/70 space-y-1 rounded-2xl bg-white/5 p-3">
            <li>🏗️ The crane swings each floor across. Tap anywhere (or Space) to drop it.</li>
            <li>✂️ Whatever hangs over the edge is cut off, so the next floor is smaller.</li>
            <li>✨ Drop it right on top for a Perfect: three in a row and the floor grows back.</li>
            <li>💵 Pass a stage for {target ? money(CFG.stages[st].gems) : "glory"}; each Perfect pays {money(CFG.perfectAed)}. Your floors count for your crew&apos;s build.</li>
          </ul>
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
          <button onClick={() => void start()} className="w-full h-14 rounded-2xl bg-amber-400 text-amber-950 text-lg font-black">Start building ▶</button>
          <button onClick={onClose} className="w-full text-sm font-bold text-white/50">Back</button>
        </Panel>
      )}

      {phase === "done" && result && (
        <Panel>
          <p className="text-center text-5xl">{result.passed ? "🏆" : result.newBest ? "🎉" : "🏗️"}</p>
          <h2 className="text-center text-2xl font-black">{result.floors} floors{result.newBest ? " · new best!" : ""}</h2>
          <p className="text-center text-sm text-white/70">{result.perfects} perfect drop{result.perfects === 1 ? "" : "s"} · best {result.best}</p>
          {result.passed && <p className="rounded-2xl bg-emerald-500/20 text-emerald-200 text-center p-2 text-sm font-black">Stage {result.stage} of {CFG.stages.length} built!</p>}
          {result.aed > 0 && <p className="text-center text-lg font-black text-amber-300">+{money(result.aed, true)}</p>}
          {result.cityDone && <p className="text-center text-sm font-black text-fuchsia-300">You built all of {lm.cityName}! Your Builder title is in the Store.</p>}
          {result.crew && result.floors > 0 && <p className="text-center text-xs text-sky-200">+{result.floors} floors for your crew&apos;s build this week.</p>}
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
          <button onClick={() => void start()} className="w-full h-14 rounded-2xl bg-amber-400 text-amber-950 text-lg font-black">{CFG.stages[result.stage] ? `Build stage ${result.stage + 1} ▶` : "Play again ▶"}</button>
          <button onClick={onClose} className="w-full text-sm font-bold text-white/50">Back to the landmarks</button>
        </Panel>
      )}
    </main>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-[100] bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
      <div className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-[2rem] bg-gradient-to-b from-sky-900 to-slate-950 border border-sky-400/30 p-5 space-y-3 shadow-2xl">{children}</div>
    </div>
  );
}
