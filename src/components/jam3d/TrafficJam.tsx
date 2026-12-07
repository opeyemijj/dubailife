"use client";
/* eslint-disable react-hooks/immutability -- the frame loop moves the game's live state, as in every scene here */

// Traffic Jam: a 3D puzzle of Dubai junctions (src/lib/jamLevels.ts makes the levels). Every car faces one way; tap one
// and it drives forward. A clear road and it's gone; anything in the way and it crashes into it and backs up: a move
// gone and a repair bill. Clear the junction before the moves (or, every fifth level, the clock) run out. Stars: no
// crashes ⭐⭐⭐, one or two ⭐⭐, more ⭐. The money is the level game's (src/lib/levelGames.ts, LevelShell).

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { canvasQuality } from "@/lib/device";
import { useMoney } from "@/lib/money";
import { LG } from "@/lib/levelGames";
import { JAM_AREAS, blocker, cellsOf, jamLevel, jamStars, type JamCar, type JamLevel } from "@/lib/jamLevels";
import { LevelShell, type PlayProps } from "@/components/levelgames/LevelShell";
import type { Tone } from "@/components/levelgames/LevelUI";
import { gameAudio } from "@/utils/gameAudio";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";

const G = LG.games.jam;
const TONE: Tone = { panel: "from-sky-900 to-slate-950", accent: "bg-yellow-400", accentText: "text-slate-950", node: "bg-sky-600 text-white" };
const CONT_SECONDS = 15;

interface Anim { kind: "exit" | "crash" | "tow"; at: number; gap: number }
interface Live { t: number; left: JamCar[]; anims: Map<number, Anim>; hidden: Set<number>; moves: number; crashes: number; shake: Map<number, number>; timeUsed: number; ended: boolean }

const yawOf = (c: JamCar) => (c.axis === "h" ? (c.dir > 0 ? 0 : Math.PI) : c.dir > 0 ? -Math.PI / 2 : Math.PI / 2);
const centre = (c: JamCar, L: JamLevel): [number, number] => {
  const cells = cellsOf(c), x = cells.reduce((a, [cx]) => a + cx, 0) / cells.length, y = cells.reduce((a, [, cy]) => a + cy, 0) / cells.length;
  return [x - L.cols / 2 + 0.5, y - L.rows / 2 + 0.5];
};

// ---------------------------------------------------------------- what you see

function Vehicle({ c }: { c: JamCar }) {
  const L = c.len * 0.94 - 0.12, W = 0.7;
  const body = c.kind === "taxi" ? "#f5f0e1" : c.color;
  const wheel = (x: number, z: number, i: number) => <mesh key={i} position={[x, 0.13, z]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.13, 0.13, 0.1, 14]} /><meshStandardMaterial color="#111827" /></mesh>;
  const wx = L / 2 - 0.22;
  return (
    <group>
      {c.kind === "bus" ? (
        <>
          <mesh position={[0, 0.48, 0]} castShadow><boxGeometry args={[L, 0.72, W]} /><meshStandardMaterial color={body} /></mesh>
          <mesh position={[0, 0.6, 0]}><boxGeometry args={[L - 0.1, 0.24, W + 0.01]} /><meshStandardMaterial color="#0f172a" metalness={0.4} roughness={0.2} /></mesh>
          <mesh position={[0, 0.86, 0]}><boxGeometry args={[L, 0.04, W]} /><meshStandardMaterial color="#e2e8f0" /></mesh>
        </>
      ) : c.kind === "truck" ? (
        <>
          <mesh position={[L / 2 - 0.3, 0.42, 0]} castShadow><boxGeometry args={[0.6, 0.6, W]} /><meshStandardMaterial color={body} /></mesh>
          <mesh position={[L / 2 - 0.18, 0.55, 0]}><boxGeometry args={[0.3, 0.26, W + 0.01]} /><meshStandardMaterial color="#0f172a" metalness={0.4} roughness={0.2} /></mesh>
          <mesh position={[-0.33, 0.52, 0]} castShadow><boxGeometry args={[L - 0.66, 0.8, W + 0.04]} /><meshStandardMaterial color="#f8fafc" /></mesh>
          <mesh position={[-0.33, 0.52, W / 2 + 0.03]}><boxGeometry args={[L - 0.8, 0.3, 0.01]} /><meshStandardMaterial color={c.color} /></mesh>
        </>
      ) : (
        <>
          <mesh position={[0, 0.28, 0]} castShadow><boxGeometry args={[L, 0.3, W]} /><meshStandardMaterial color={body} metalness={0.3} roughness={0.45} /></mesh>
          <mesh position={[-L * 0.08, 0.53, 0]} castShadow><boxGeometry args={[L * 0.52, 0.24, W - 0.08]} /><meshStandardMaterial color={body} metalness={0.3} roughness={0.45} /></mesh>
          <mesh position={[-L * 0.08, 0.53, 0]}><boxGeometry args={[L * 0.54, 0.17, W - 0.06]} /><meshStandardMaterial color="#0f172a" metalness={0.5} roughness={0.15} /></mesh>
          {c.kind === "taxi" && <mesh position={[-L * 0.08, 0.7, 0]}><boxGeometry args={[0.22, 0.09, 0.3]} /><meshStandardMaterial color="#dc2626" emissive="#dc2626" emissiveIntensity={0.6} /></mesh>}
        </>
      )}
      {[wheel(wx, W / 2, 0), wheel(wx, -W / 2, 1), wheel(-wx, W / 2, 2), wheel(-wx, -W / 2, 3)]}
      {/* Headlights at the front: the way it drives */}
      {[-0.2, 0.2].map((z) => <mesh key={z} position={[L / 2 + 0.005, 0.3, z]}><boxGeometry args={[0.02, 0.08, 0.14]} /><meshStandardMaterial color="#fef9c3" emissive="#fde047" emissiveIntensity={1.2} /></mesh>)}
      {/* The arrow on the roof */}
      <mesh position={[0, c.kind === "bus" ? 0.9 : c.kind === "truck" ? 0.94 : 0.67, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.2, 3]} /><meshBasicMaterial color="#ffffff" />
      </mesh>
    </group>
  );
}

function Junction({ L }: { L: JamLevel }) {
  const w = L.cols, h = L.rows;
  const blocks = useMemo(() => {
    const out: Array<{ x: number; z: number; sx: number; sz: number; h: number; c: string }> = [];
    const r = (i: number) => (Math.sin(i * 127.1 + L.level * 3.7) * 43758.5453) % 1;
    for (let i = 0; i < 26; i++) {
      const side = i % 4, k = Math.floor(i / 4);
      const along = -6 + k * 2.4 + Math.abs(r(i)) * 0.8;
      const out1 = 2.6 + Math.abs(r(i + 9)) * 1.6;
      const hh = 1.5 + Math.abs(r(i + 3)) * (i % 5 === 0 ? 9 : 4);
      const x = side === 0 ? -w / 2 - out1 : side === 1 ? w / 2 + out1 : along, z = side === 2 ? -h / 2 - out1 : side === 3 ? h / 2 + out1 : along;
      out.push({ x, z, sx: 1.6, sz: 1.6, h: hh, c: ["#e2e8f0", "#cbd5e1", "#fde68a", "#bae6fd", "#f5d0a9"][i % 5] });
    }
    return out;
  }, [L.level, w, h]);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow><planeGeometry args={[60, 60]} /><meshStandardMaterial color="#d6c6a5" /></mesh>
      {/* Roads leading away on all four sides */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]}><planeGeometry args={[w, 60]} /><meshStandardMaterial color="#374151" /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.009, 0]}><planeGeometry args={[60, h]} /><meshStandardMaterial color="#374151" /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow><planeGeometry args={[w, h]} /><meshStandardMaterial color="#2b3340" /></mesh>
      {/* Lane lines */}
      {Array.from({ length: w - 1 }, (_, i) => <mesh key={`v${i}`} rotation={[-Math.PI / 2, 0, 0]} position={[i + 1 - w / 2, 0.003, 0]}><planeGeometry args={[0.03, h]} /><meshBasicMaterial color="#94a3b8" transparent opacity={0.35} /></mesh>)}
      {Array.from({ length: h - 1 }, (_, i) => <mesh key={`h${i}`} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, i + 1 - h / 2]}><planeGeometry args={[w, 0.03]} /><meshBasicMaterial color="#94a3b8" transparent opacity={0.35} /></mesh>)}
      {/* The yellow box junction */}
      {[[-w / 2, 0, 0.08, h], [w / 2, 0, 0.08, h], [0, -h / 2, w, 0.08], [0, h / 2, w, 0.08]].map(([x, z, sx, sz], i) => <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[x, 0.004, z]}><planeGeometry args={[sx, sz]} /><meshBasicMaterial color="#facc15" /></mesh>)}
      {/* Pavements at the corners */}
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz], i) => <mesh key={i} position={[sx * (w / 2 + 15), 0.06, sz * (h / 2 + 15)]}><boxGeometry args={[30, 0.12, 30]} /><meshStandardMaterial color="#cbd5e1" /></mesh>)}
      {blocks.map((b, i) => (
        <group key={i} position={[b.x, 0, b.z]}>
          <mesh position={[0, b.h / 2, 0]} castShadow><boxGeometry args={[b.sx, b.h, b.sz]} /><meshStandardMaterial color={b.c} /></mesh>
          <mesh position={[0, b.h / 2, b.sz / 2 + 0.01]}><planeGeometry args={[b.sx * 0.8, b.h * 0.85]} /><meshStandardMaterial color="#7dd3fc" emissive="#38bdf8" emissiveIntensity={0.15} transparent opacity={0.55} /></mesh>
        </group>
      ))}
      {[[-w / 2 - 1.1, -h / 2 - 1.1], [w / 2 + 1.1, -h / 2 - 1.1], [-w / 2 - 1.1, h / 2 + 1.1], [w / 2 + 1.1, h / 2 + 1.1]].map(([x, z], i) => (
        <group key={i} position={[x, 0.12, z]}>
          <mesh position={[0, 1, 0]}><cylinderGeometry args={[0.07, 0.1, 2, 8]} /><meshStandardMaterial color="#92400e" /></mesh>
          {[0, 1, 2, 3, 4].map((k) => <mesh key={k} position={[Math.cos(k * 1.25) * 0.45, 2.05, Math.sin(k * 1.25) * 0.45]} rotation={[Math.sin(k * 1.25) * 0.6, 0, -Math.cos(k * 1.25) * 0.6]}><boxGeometry args={[0.9, 0.04, 0.22]} /><meshStandardMaterial color="#15803d" /></mesh>)}
        </group>
      ))}
      {L.barriers.map(([bx, by], i) => (
        <group key={i} position={[bx - w / 2 + 0.5, 0, by - h / 2 + 0.5]}>
          <mesh position={[0, 0.25, 0]} castShadow><boxGeometry args={[0.82, 0.5, 0.82]} /><meshStandardMaterial color="#d1d5db" /></mesh>
          {[0.15, 0.35].map((y) => <mesh key={y} position={[0, y, 0]}><boxGeometry args={[0.84, 0.07, 0.84]} /><meshStandardMaterial color="#f97316" /></mesh>)}
        </group>
      ))}
    </group>
  );
}

function Scene({ L, live, onTap, towing }: { L: JamLevel; live: React.RefObject<Live>; onTap: (id: number) => void; towing: boolean }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const refs = useRef<Record<number, THREE.Group | null>>({});
  useFrame((_, raw) => {
    const s = live.current, dt = Math.min(raw, 0.05);
    s.t += dt;
    // The camera: far enough back for the whole junction on this screen.
    const aspect = size.width / Math.max(1, size.height), tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const d = Math.max((L.cols / 2 + 0.9) / (tan * aspect), (L.rows / 2 + 1.4) / tan) * 1.02;
    camera.position.set(0, d * 0.93, d * 0.42);
    camera.lookAt(0, 0, 0.25);
    for (const c of L.cars) {
      const g = refs.current[c.id];
      if (!g) continue;
      const [x, z] = centre(c, L), a = s.anims.get(c.id), yaw = yawOf(c);
      const fx = Math.cos(yaw), fz = -Math.sin(yaw);
      let off = 0, y = 0;
      if (a) {
        const t = s.t - a.at;
        if (a.kind === "exit") { off = 4 * t * t + 2.5 * t; if (off > Math.max(L.cols, L.rows) + 6) { s.hidden.add(c.id); s.anims.delete(c.id); } }
        else if (a.kind === "tow") { y = Math.min(6, t * t * 9); if (t > 0.9) { s.hidden.add(c.id); s.anims.delete(c.id); } }
        else {
          const go = a.gap + 0.1, fwd = 0.08 + go * 0.06;
          off = t < fwd ? (t / fwd) * go : t < fwd + 0.35 ? go * (1 - (t - fwd) / 0.35) : 0;
          if (t >= fwd + 0.35) s.anims.delete(c.id);
        }
      }
      const sh = s.shake.get(c.id);
      let jx = 0;
      if (sh !== undefined) { const t = s.t - sh; if (t > 0.4) s.shake.delete(c.id); else jx = Math.sin(t * 60) * 0.06 * (1 - t / 0.4); }
      g.visible = !s.hidden.has(c.id);
      g.position.set(x + fx * off + jx, y, z + fz * off);
      g.rotation.y = yaw;
    }
  });
  return (
    <>
      <color attach="background" args={["#7dd3fc"]} />
      <hemisphereLight args={["#e0f2fe", "#a16207", 0.7]} />
      <directionalLight position={[5, 12, 6]} intensity={1.4} />
      <Junction L={L} />
      {L.cars.map((c) => (
        <group key={c.id} ref={(g) => { refs.current[c.id] = g; }} onPointerDown={(e) => { e.stopPropagation(); onTap(c.id); }}>
          <Vehicle c={c} />
          {/* A bigger, invisible target to tap */}
          <mesh position={[0, 0.4, 0]} visible={false}><boxGeometry args={[c.len * 0.96, 0.9, 0.96]} /><meshBasicMaterial /></mesh>
          {towing && <mesh position={[0, 1.15, 0]}><sphereGeometry args={[0.09, 10, 8]} /><meshBasicMaterial color="#facc15" /></mesh>}
        </group>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- playing a level

function JamPlay({ run, continues, paused, stuck, won, quit }: PlayProps) {
  const money = useMoney();
  const L = useMemo(() => jamLevel(run.level), [run.level]);
  const quality = useMemo(() => canvasQuality(), []);
  const live = useRef<Live>({ t: 0, left: [...L.cars], anims: new Map(), hidden: new Set(), moves: 0, crashes: 0, shake: new Map(), timeUsed: 0, ended: false });
  const [hud, setHud] = useState({ moves: 0, crashes: 0, left: L.cars.length, time: 0 });
  const [tows, setTows] = useState(run.boosters.includes("tow") ? 1 : 0);
  const [towing, setTowing] = useState(false);
  const [toast, setToast] = useState<{ text: string; bad: boolean; n: number } | null>(null);
  const insured = run.boosters.includes("insurance");
  const limit = L.moves + (run.boosters.includes("moves5") ? 5 : 0) + continues * LG.continues.moves;
  const seconds = L.seconds !== null ? L.seconds + continues * CONT_SECONDS : null;
  const crashCost = run.paid && !insured ? run.mistake : 0;
  const sync = () => { const s = live.current; setHud({ moves: s.moves, crashes: s.crashes, left: s.left.length, time: s.timeUsed }); };
  const say = (text: string, bad: boolean) => setToast({ text, bad, n: Date.now() });
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 1400); return () => clearTimeout(t); }, [toast]);
  // A continue: you're back in (more moves, more time).
  useEffect(() => { live.current.ended = false; }, [continues]);
  // Development only: the dev page's tests read and steer the game.
  useEffect(() => { (window as unknown as { __JAM: unknown }).__JAM = { live, L, tap: (id: number) => tapRef.current(id) }; });

  const check = () => {
    const s = live.current;
    if (s.ended) return;
    if (!s.left.length) { s.ended = true; setTimeout(() => won(jamStars(s.crashes), s.crashes), 800); return; }
    if (s.moves >= limit || (seconds !== null && s.timeUsed >= seconds)) { s.ended = true; setTimeout(() => stuck(s.crashes), 600); }
  };
  const tap = (id: number) => {
    const s = live.current;
    if (paused || s.ended) return;
    const c = s.left.find((x) => x.id === id);
    if (!c || s.anims.has(id)) return;
    if (towing) {
      s.left = s.left.filter((x) => x.id !== id); s.anims.set(id, { kind: "tow", at: s.t, gap: 0 });
      setTows((n) => n - 1); setTowing(false); gameAudio.sfx("levelup"); say("🛻 Towed away!", false);
      sync(); check(); return;
    }
    s.moves++;
    const b = blocker(c, s.left, L.barriers, L.cols, L.rows);
    if (!b) {
      s.left = s.left.filter((x) => x.id !== id); s.anims.set(id, { kind: "exit", at: s.t, gap: 0 });
      gameAudio.sfx("move");
    } else {
      s.crashes++; s.anims.set(id, { kind: "crash", at: s.t, gap: b.gap });
      if (b.car) s.shake.set(b.car.id, s.t + 0.1 + b.gap * 0.06);
      gameAudio.sfx("honk"); setTimeout(() => gameAudio.sfx("error"), 120);
      say(crashCost ? `💥 Crash! Repairs −${money(crashCost)}` : insured ? "💥 Crash! (insured)" : "💥 Crash!", true);
      if (navigator.vibrate) navigator.vibrate(60);
    }
    sync(); check();
  };
  const tapRef = useRef(tap);
  useEffect(() => { tapRef.current = tap; });

  // The clock (every fifth level).
  useEffect(() => {
    if (seconds === null || paused) return;
    const t = setInterval(() => { const s = live.current; if (s.ended) return; s.timeUsed += 0.25; sync(); check(); }, 250);
    return () => clearInterval(t);
  });

  const movesLeft = Math.max(0, limit - hud.moves);
  const stars = jamStars(hud.crashes);
  const rewardNow = run.paid ? Math.round(run.reward * G.starsX[stars - 1] * (run.replay ? G.replayX : 1)) : 0;
  const timeLeft = seconds !== null ? Math.max(0, Math.ceil(seconds - hud.time)) : null;

  return (
    <div className="absolute inset-0">
      <Canvas frameloop="demand" dpr={quality.dpr} shadows={false} camera={{ fov: 45, near: 0.1, far: 120, position: [0, 12, 6] }} gl={{ powerPreference: quality.powerPreference, antialias: quality.antialias }}><AdaptiveFrames idle={60} />
        <Scene L={L} live={live} onTap={(id) => tapRef.current(id)} towing={towing} />
      </Canvas>
      <div className="absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 flex items-start gap-2 pointer-events-none">
        <div className="flex-1 max-w-md rounded-2xl bg-slate-950/75 px-3 py-2">
          <div className="flex items-center justify-between text-xs font-black"><span>🚗 Level {run.level} · {L.area}</span>{timeLeft !== null && <span className={`tabular-nums ${timeLeft <= 10 ? "text-rose-300 animate-pulse" : ""}`}>⏱ {timeLeft}s</span>}</div>
          <div className="mt-1 flex items-end justify-between">
            <span><span className={`text-3xl font-black tabular-nums ${movesLeft <= 2 ? "text-rose-300" : ""}`}>{movesLeft}</span><span className="text-xs font-bold text-white/60"> moves left</span></span>
            <span className="text-right text-[11px] font-black"><span className="block">{hud.left} cars to go</span><span className="block">{"⭐".repeat(stars)}{insured ? " · 🛡️" : ""}</span></span>
          </div>
          {run.paid && (
            <div className="mt-0.5 flex justify-between text-[11px] font-black">
              <span className="text-rose-300">{hud.crashes ? `${hud.crashes} crash${hud.crashes > 1 ? "es" : ""} · −${money(hud.crashes * crashCost)}` : "No crashes 👌"}</span>
              <span className="text-emerald-300">Clear it: +{money(rewardNow)}</span>
            </div>
          )}
        </div>
        <button onClick={() => quit(live.current.crashes)} className="pointer-events-auto rounded-full bg-black/60 px-3 py-2 text-xs font-black">Give up</button>
      </div>
      {toast && <p key={toast.n} className={`absolute z-[80] top-[28%] inset-x-0 text-center pointer-events-none text-xl font-black drop-shadow animate-[nyPop_0.4s_ease-out] ${toast.bad ? "text-rose-400" : "text-emerald-300"}`}>{toast.text}</p>}
      <div className="absolute z-[80] inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] flex flex-col items-center gap-2 pointer-events-none">
        {tows > 0 && <button onClick={() => setTowing((v) => !v)} className={`pointer-events-auto rounded-2xl px-4 py-3 text-sm font-black shadow-xl ${towing ? "bg-yellow-400 text-slate-950 animate-pulse" : "bg-slate-950/80"}`}>🛻 {towing ? "Tap a car to tow it" : `Tow truck (${tows})`}</button>}
        <p className="rounded-full bg-slate-950/70 px-3 py-1 text-xs font-bold">Tap a car to drive it out the way it&apos;s facing.</p>
      </div>
    </div>
  );
}

export function TrafficJam({ onClose, demo }: { onClose: () => void; demo?: { level: number } }) {
  return (
    <LevelShell game="jam" title={G.name} icon="🚗" tone={TONE} areas={JAM_AREAS} demo={demo} onClose={onClose} Play={JamPlay}
      describe={(n) => { const L = jamLevel(n); return `${L.area} · ${L.cars.length} vehicles · ${L.moves} moves${L.seconds ? ` · ⏱ ${L.seconds}s` : ""}${L.barriers.length ? " · roadworks" : ""}`; }}
      rules={["🚗 Tap a car: it drives the way its arrow points.", "💥 Something in the way? It crashes: a move gone and a repair bill.", `⭐⭐⭐ with no crashes. Clear the junction before your moves run out.`, "⏱ Every fifth level is against the clock."]} />
  );
}
