"use client";
/* eslint-disable react-hooks/immutability -- the frame loop moves the token and the dice, as in every scene here */

// Dubai Dice Board: a 3D board game round a city (Dubai Life's own). Roll two dice and your supercar drives round 24
// tiles: cafés, souks and yachts pay board coins, Salik tolls, speed cameras and police checks take them, Chance can go
// either way. Stop the power meter in the green for a perfect roll (more coins). A multiplier uses more rolls for
// bigger tiles, good and bad. Board coins build the city's five landmarks in the middle, four stages each: every stage
// pays AED, and a finished city pays more and opens the next one. The dice are rolled by the server (src/lib/diceBoard.ts).

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { canvasQuality } from "@/lib/device";
import { useMoney } from "@/lib/money";
import { DB, diceBuild, diceBuyRolls, diceError, diceRoll, diceState, type BuildResult, type DiceState, type RollResult } from "@/lib/diceBoard";
import { gameAudio } from "@/utils/gameAudio";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";

const SP = 1.2;
const tilePos = (i: number): [number, number] => {
  const k = ((i % 24) + 24) % 24;
  if (k <= 6) return [(3 - k) * SP, 3 * SP];
  if (k <= 12) return [-3 * SP, (3 - (k - 6)) * SP];
  if (k <= 18) return [(-3 + (k - 12)) * SP, -3 * SP];
  return [3 * SP, (-3 + (k - 18)) * SP];
};
const TILE_LOOK: Record<string, { color: string; icon: string }> = {
  go: { color: "#facc15", icon: "🏁" }, rent: { color: "#5eead4", icon: "🪙" }, chance: { color: "#a78bfa", icon: "❓" },
  toll: { color: "#fb923c", icon: "🚧" }, camera: { color: "#f87171", icon: "📸" }, police: { color: "#ef4444", icon: "🚓" }, bonus: { color: "#4ade80", icon: "🎁" },
};
const SPOTS: Array<[number, number]> = [[-1.5, -1.3], [1.5, -1.3], [0, 0.1], [-1.5, 1.5], [1.5, 1.5]];
const FACE_ROT: Record<number, [number, number, number]> = { 1: [0, 0, 0], 6: [Math.PI, 0, 0], 2: [0, 0, Math.PI / 2], 5: [0, 0, -Math.PI / 2], 3: [-Math.PI / 2, 0, 0], 4: [Math.PI / 2, 0, 0] };
const PIPS: Record<number, Array<[number, number]>> = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] };

interface Live { pos: number; path: number[]; hopAt: number; t: number; dice: { rolling: boolean; at: number; faces: [number, number] | null; settleAt: number }; onArrive: (() => void) | null }

// ---------------------------------------------------------------- pieces

function Die() {
  const face = (v: number, n: [number, number, number], rot: [number, number, number]) => (
    <group key={v} rotation={rot}>
      {PIPS[v].map(([a, b], i) => <mesh key={i} position={[a * 0.11 + n[0] * 0, 0.161, b * 0.11]}><cylinderGeometry args={[0.035, 0.035, 0.01, 10]} /><meshStandardMaterial color={v === 1 ? "#dc2626" : "#111827"} /></mesh>)}
    </group>
  );
  return (
    <group>
      <mesh><boxGeometry args={[0.32, 0.32, 0.32]} /><meshStandardMaterial color="#fafafa" roughness={0.3} /></mesh>
      {/* Each face's pips, turned so value v faces up when the die is turned by FACE_ROT[v]. */}
      {face(1, [0, 1, 0], [0, 0, 0])}
      {face(6, [0, -1, 0], [Math.PI, 0, 0])}
      {face(2, [1, 0, 0], [0, 0, -Math.PI / 2])}
      {face(5, [-1, 0, 0], [0, 0, Math.PI / 2])}
      {face(3, [0, 0, 1], [Math.PI / 2, 0, 0])}
      {face(4, [0, 0, -1], [-Math.PI / 2, 0, 0])}
    </group>
  );
}

function Landmark({ i, stage }: { i: number; stage: number }) {
  const gold = stage >= 4, h = [0.05, 0.6, 1.2, 1.9, 2.1][stage];
  const mat = (c: string) => <meshStandardMaterial color={c} emissive={gold ? "#f59e0b" : "#000000"} emissiveIntensity={gold ? 0.25 : 0} metalness={gold ? 0.4 : 0.1} roughness={0.5} />;
  const [x, z] = SPOTS[i];
  if (stage === 0) return <mesh position={[x, 0.07, z]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.45, 0.52, 4, 1, Math.PI / 4]} /><meshBasicMaterial color="#ffffff" transparent opacity={0.6} /></mesh>;
  return (
    <group position={[x, 0.06, z]}>
      {stage === 1 && <mesh position={[0, 0.35, 0]}><boxGeometry args={[0.8, 0.7, 0.8]} /><meshBasicMaterial color="#fbbf24" wireframe /></mesh>}
      {stage >= 1 && i === 0 && <group><mesh position={[0, h / 2 + 0.2, 0]}><boxGeometry args={[0.5, h + 0.4, 0.5]} />{mat("#bae6fd")}</mesh>{stage >= 3 && <mesh position={[0, h + 0.75, 0]}><coneGeometry args={[0.12, 0.6, 8]} />{mat("#e2e8f0")}</mesh>}</group>}
      {stage >= 1 && i === 1 && <group><mesh position={[0, 0.12, 0]}><boxGeometry args={[1, 0.24, 0.7]} />{mat("#f8fafc")}</mesh>{stage >= 2 && <mesh position={[0, 0.4, 0]}><boxGeometry args={[0.7, 0.3, 0.5]} />{mat("#e0f2fe")}</mesh>}{stage >= 3 && <mesh position={[0.1, 0.75, 0]}><cylinderGeometry args={[0.02, 0.02, 0.7, 6]} />{mat("#94a3b8")}</mesh>}</group>}
      {stage >= 1 && i === 2 && <group><mesh position={[0, 0.2 + h * 0.3, 0]} rotation={[0, 0, 0]}><torusGeometry args={[0.25 + h * 0.2, 0.04, 8, 30]} />{mat("#f1f5f9")}</mesh><mesh position={[0, 0.2, 0]}><boxGeometry args={[0.15, 0.4, 0.3]} />{mat("#64748b")}</mesh></group>}
      {stage >= 1 && i === 3 && <group><mesh position={[0, h * 0.2 + 0.1, 0]}><boxGeometry args={[1.1, h * 0.4 + 0.2, 0.8]} />{mat("#fde68a")}</mesh>{stage >= 3 && <mesh position={[0, h * 0.4 + 0.25, 0]}><sphereGeometry args={[0.3, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />{mat("#fef3c7")}</mesh>}</group>}
      {stage >= 1 && i === 4 && <group><mesh position={[0, 0.1, 0]}><cylinderGeometry args={[0.5, 0.55, 0.2, 18]} />{mat("#99f6e4")}</mesh>{stage >= 2 && [-0.25, 0.25].map((u) => <group key={u} position={[u, 0.2, 0]}><mesh position={[0, 0.2, 0]}><cylinderGeometry args={[0.015, 0.015, 0.4, 6]} />{mat("#f8fafc")}</mesh><mesh position={[0, 0.42, 0]}><coneGeometry args={[0.2, 0.12, 10]} />{mat(u > 0 ? "#f472b6" : "#fbbf24")}</mesh></group>)}</group>}
      {gold && <pointLight position={[0, 1.2, 0]} intensity={2} distance={2.5} color="#fde68a" />}
    </group>
  );
}

function Supercar() {
  return (
    <group scale={0.55}>
      <mesh position={[0, 0.22, 0]}><boxGeometry args={[1, 0.24, 0.55]} /><meshStandardMaterial color="#facc15" metalness={0.6} roughness={0.25} /></mesh>
      <mesh position={[-0.05, 0.4, 0]}><boxGeometry args={[0.45, 0.16, 0.48]} /><meshStandardMaterial color="#0f172a" metalness={0.5} roughness={0.1} /></mesh>
      {[[0.32, 0.27], [0.32, -0.27], [-0.32, 0.27], [-0.32, -0.27]].map(([x, z], i) => <mesh key={i} position={[x, 0.12, z]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.12, 0.12, 0.08, 12]} /><meshStandardMaterial color="#111827" /></mesh>)}
    </group>
  );
}

function Scene({ live, state, flash }: { live: React.RefObject<Live>; state: DiceState; flash: number | null }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const car = useRef<THREE.Group>(null);
  const die0 = useRef<THREE.Group>(null), die1 = useRef<THREE.Group>(null);
  useFrame((_, raw) => {
    const s = live.current, dt = Math.min(raw, 0.05);
    s.t += dt;
    const aspect = size.width / Math.max(1, size.height), tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const d = Math.max((3 * SP + 1) / (tan * aspect), (3 * SP + 2.2) / tan);
    camera.position.set(0, d * 0.9, d * 0.5);
    camera.lookAt(0, 0, 0.4);
    // The car hops tile to tile along the path.
    if (car.current) {
      let [x, z] = tilePos(s.pos), y = 0.12, yaw = 0;
      if (s.path.length) {
        const k = Math.min(1, (s.t - s.hopAt) / 0.2), [nx, nz] = tilePos(s.path[0]);
        yaw = Math.atan2(-(nz - z), nx - x);
        x += (nx - x) * k; z += (nz - z) * k; y += Math.sin(k * Math.PI) * 0.45;
        if (k >= 1) { s.pos = s.path.shift()!; s.hopAt = s.t; gameAudio.sfx("step"); if (!s.path.length && s.onArrive) { const f = s.onArrive; s.onArrive = null; f(); } }
        car.current.rotation.y = yaw;
      }
      car.current.position.set(x, y, z);
    }
    // The dice: tumbling while the server rolls, then settling on their faces.
    [die0.current, die1.current].forEach((g, i) => {
      if (!g) return;
      const D = s.dice, bx = i ? 0.45 : -0.45;
      if (D.rolling && !D.faces) { g.position.set(bx, 1.2 + Math.abs(Math.sin(s.t * 9 + i)) * 0.5, 0.6); g.rotation.x += dt * 13; g.rotation.y += dt * 9; g.rotation.z += dt * 11; }
      else if (D.faces) {
        const k = Math.min(1, (s.t - D.settleAt) / 0.45), want = FACE_ROT[D.faces[i]];
        g.position.set(bx, 0.4 + (1 - k) * 0.9, 0.6);
        g.rotation.x += (want[0] - g.rotation.x) * Math.min(1, dt * 12); g.rotation.y += (want[1] + i * 0.4 - g.rotation.y) * Math.min(1, dt * 12); g.rotation.z += (want[2] - g.rotation.z) * Math.min(1, dt * 12);
      } else { g.position.set(bx, 0.4, 0.6); }
    });
  });
  return (
    <>
      <color attach="background" args={["#0c4a6e"]} />
      <hemisphereLight args={["#e0f2fe", "#0f172a", 0.8]} />
      <directionalLight position={[4, 10, 6]} intensity={1.3} />
      {/* The sea, the board and the park in the middle */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.2, 0]}><planeGeometry args={[60, 60]} /><meshStandardMaterial color="#0369a1" /></mesh>
      <mesh position={[0, -0.08, 0]}><boxGeometry args={[7 * SP + 0.5, 0.2, 7 * SP + 0.5]} /><meshStandardMaterial color="#f5f0e1" /></mesh>
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[5 * SP - 0.1, 5 * SP - 0.1]} /><meshStandardMaterial color="#86efac" /></mesh>
      {Array.from({ length: 24 }, (_, i) => {
        const t = DB.tiles[i] as { type: string; name: string; coins?: number }, look = TILE_LOOK[t.type], [x, z] = tilePos(i);
        const amt = t.coins !== undefined ? Math.round(t.coins * state.income) : null;
        return (
          <group key={i} position={[x, 0.06, z]}>
            <mesh><boxGeometry args={[SP - 0.06, 0.1, SP - 0.06]} /><meshStandardMaterial color={look.color} emissive={flash === i ? "#ffffff" : "#000000"} emissiveIntensity={flash === i ? 0.6 : 0} /></mesh>
            <Html position={[0, 0.08, 0]} center distanceFactor={12} zIndexRange={[10, 0]}>
              <div className="pointer-events-none flex flex-col items-center leading-none text-center w-14">
                <span className="text-lg">{look.icon}</span>
                <span className="text-[8px] font-black text-slate-900 mt-0.5">{t.name}</span>
                {amt !== null && <span className={`text-[9px] font-black ${amt < 0 ? "text-rose-700" : "text-emerald-800"}`}>{amt > 0 ? "+" : ""}{amt}</span>}
              </div>
            </Html>
          </group>
        );
      })}
      {[0, 1, 2, 3, 4].map((i) => <Landmark key={i} i={i} stage={state.builds[String(i)] ?? 0} />)}
      {[[-2.3, 0.5], [2.3, 0.4], [0, -2.2], [0, 2.4]].map(([x, z], i) => <group key={i} position={[x, 0.05, z]}><mesh position={[0, 0.35, 0]}><cylinderGeometry args={[0.04, 0.06, 0.7, 6]} /><meshStandardMaterial color="#92400e" /></mesh><mesh position={[0, 0.75, 0]}><sphereGeometry args={[0.25, 10, 8]} /><meshStandardMaterial color="#15803d" /></mesh></group>)}
      <group ref={car}><Supercar /></group>
      <group ref={die0} scale={1.7}><Die /></group>
      <group ref={die1} scale={1.7}><Die /></group>
    </>
  );
}

// ---------------------------------------------------------------- the game

function useMeter(on: boolean) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!on) return;
    let raf = 0; const t0 = performance.now();
    const f = () => { const p = ((performance.now() - t0) / 1100) % 2; setV(p < 1 ? p : 2 - p); raf = requestAnimationFrame(f); };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [on]);
  return v;
}
const GREEN = [0.42, 0.58];

export function DiceBoard({ onClose, demo }: { onClose: () => void; demo?: boolean }) {
  const money = useMoney();
  const quality = useMemo(() => canvasQuality(), []);
  const [state, setState] = useState<DiceState | null>(null);
  const [mult, setMult] = useState(1);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<"build" | "rolls" | null>(null);
  const [toast, setToast] = useState<{ text: string; sub?: string; good: boolean; n: number } | null>(null);
  const [done, setDone] = useState<BuildResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<number | null>(null);
  const live = useRef<Live>({ pos: 0, path: [], hopAt: 0, t: 0, dice: { rolling: false, at: 0, faces: null, settleAt: 0 }, onArrive: null });
  const meter = useMeter(!busy && !sheet);
  const meterRef = useRef(0);
  useEffect(() => { meterRef.current = meter; }, [meter]);
  useEffect(() => { (window as unknown as { __DICE: unknown }).__DICE = { live, state }; });
  useEffect(() => {
    let off = false;
    void diceState(demo).then((s) => { if (!off) { setState(s); live.current.pos = s.pos; } }).catch(() => setError("Couldn't open the board."));
    return () => { off = true; };
  }, [demo]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2200); return () => clearTimeout(t); }, [toast]);
  const mults = DB.multipliers.filter((m) => m === 1 || (state?.rolls ?? 0) >= m);
  const m = Math.min(mult, Math.max(...mults));

  const roll = async () => {
    if (!state || busy) return;
    if (state.rolls < m) { setSheet("rolls"); return; }
    const perfect = meterRef.current >= GREEN[0] && meterRef.current <= GREEN[1];
    setBusy(true); setError(null);
    const s = live.current;
    s.dice = { rolling: true, at: s.t, faces: null, settleAt: 0 };
    gameAudio.sfx("dice");
    let r: RollResult;
    try {
      const [res] = await Promise.all([diceRoll(m, perfect, demo), new Promise((ok) => setTimeout(ok, 650))]);
      r = res;
    } catch (e) { s.dice.rolling = false; setBusy(false); setError(diceError(e as { message?: string })); return; }
    s.dice = { rolling: true, at: s.dice.at, faces: [r.d1, r.d2], settleAt: s.t };
    if (perfect) setToast({ text: "PERFECT ROLL! ✨", sub: `+${DB.perfectBonusPct}% on what you win`, good: true, n: Date.now() });
    await new Promise((ok) => setTimeout(ok, 500));
    const path: number[] = [];
    for (let k = 1; k <= r.d1 + r.d2; k++) path.push((s.pos + k) % 24);
    s.path = path; s.hopAt = s.t;
    s.onArrive = () => {
      setFlash(r.to); setTimeout(() => setFlash(null), 700);
      const coinTxt = (n: number) => `${n > 0 ? "+" : "−"}${Math.abs(n).toLocaleString()} 🪙`;
      const title = r.tile.type === "chance" ? `Chance! ${coinTxt(r.tileCoins)}` : r.tileCoins ? `${r.tile.name} ${coinTxt(r.tileCoins)}` : r.tile.name;
      const sub = [r.passGo ? `Passed Start ${coinTxt(r.passGo)}` : "", r.mult > 1 ? `×${r.mult}` : ""].filter(Boolean).join(" · ");
      setToast({ text: title, sub: sub || undefined, good: r.delta >= 0, n: Date.now() });
      gameAudio.sfx(r.delta >= 0 ? (r.delta > 0 ? "cash" : "tap") : "error");
      setState(r.state);
      setBusy(false);
    };
  };
  const build = async (i: number) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const r = await diceBuild(i, demo);
      setState(r.state);
      gameAudio.sfx("levelup"); gameAudio.playCoinSound();
      if (r.boardDone) { setDone(r); setSheet(null); gameAudio.sfx("applause"); }
      else setToast({ text: `${state?.info.landmarks[i]} built!`, sub: `+${money(r.aed)}`, good: true, n: Date.now() });
    } catch (e) { setError(diceError(e as { message?: string })); }
    setBusy(false);
  };
  const buy = async (id: string) => {
    setBusy(true); setError(null);
    try { setState(await diceBuyRolls(id, demo)); setSheet(null); gameAudio.playConfirmSound(); }
    catch (e) { setError(diceError(e as { message?: string })); }
    setBusy(false);
  };

  const built = state ? [0, 1, 2, 3, 4].reduce((a, i) => a + (state.builds[String(i)] ?? 0), 0) : 0;
  const canBuild = state ? state.costs.some((c) => c !== null && c <= state.coins) : false;
  const nextRoll = state?.nextRollAt ? Math.max(0, Math.ceil((Date.parse(state.nextRollAt) - Date.now()) / 60000)) : null;

  return (
    <main className="fixed inset-0 z-[70] bg-sky-950 text-white select-none touch-none">
      {state && (
        <Canvas frameloop="demand" dpr={quality.dpr} camera={{ fov: 45, near: 0.1, far: 120, position: [0, 10, 6] }} gl={{ powerPreference: quality.powerPreference, antialias: quality.antialias }}><AdaptiveFrames idle={60} />
          <Scene live={live} state={state} flash={flash} />
        </Canvas>
      )}
      {!state && <p className="absolute inset-0 flex items-center justify-center text-white/60">{error ?? "Opening the board…"}</p>}
      {state && (
        <>
          <div className="absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 flex items-start gap-2">
            <button onClick={onClose} className="rounded-full bg-black/50 px-3 py-2 text-xs font-black">←</button>
            <div className="flex-1 rounded-2xl bg-slate-950/75 px-3 py-2">
              <div className="flex items-center justify-between text-xs font-black"><span>🎲 {state.info.name}</span><span>💳 {money(state.balance)}</span></div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-2xl font-black tabular-nums">🪙 {state.coins.toLocaleString()}</span>
                <span className="text-right text-[11px] font-black"><span className="block">🏗️ {built}/20 built</span><span className="block text-emerald-300">Finish: +{money(state.boardAed)}</span></span>
              </div>
            </div>
          </div>
          {toast && (
            <div key={toast.n} className="absolute z-[85] top-[22%] inset-x-0 text-center pointer-events-none animate-[nyPop_0.4s_ease-out]">
              <p className={`text-2xl font-black drop-shadow ${toast.good ? "text-yellow-300" : "text-rose-400"}`}>{toast.text}</p>
              {toast.sub && <p className="text-sm font-black text-white/90 drop-shadow">{toast.sub}</p>}
            </div>
          )}
          <div className="absolute z-[80] inset-x-3 bottom-[max(0.8rem,env(safe-area-inset-bottom))] space-y-2">
            {/* The power meter: stop it in the green for a perfect roll */}
            <div className="relative mx-auto max-w-sm h-4 rounded-full bg-slate-950/70 overflow-hidden border border-white/20">
              <div className="absolute inset-y-0 bg-emerald-400/80" style={{ left: `${GREEN[0] * 100}%`, width: `${(GREEN[1] - GREEN[0]) * 100}%` }} />
              <div className="absolute inset-y-0 w-1.5 -ml-0.5 bg-white shadow" style={{ left: `${meter * 100}%` }} />
            </div>
            <div className="mx-auto max-w-sm flex items-stretch gap-2">
              <button onClick={() => setSheet("build")} aria-label="Build" className={`relative w-20 rounded-2xl bg-slate-950/85 text-xs font-black flex flex-col items-center justify-center ${canBuild ? "ring-2 ring-yellow-300" : ""}`}>
                <span className="text-2xl">🏗️</span>Build{canBuild && <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500" />}
              </button>
              <button disabled={busy} onClick={() => void roll()} className="flex-1 h-20 rounded-3xl bg-gradient-to-b from-yellow-300 to-amber-500 text-amber-950 shadow-2xl active:scale-95 transition-transform disabled:opacity-60">
                <span className="block text-2xl font-black leading-none">{busy ? "Rolling…" : "ROLL"}</span>
                <span className="block text-xs font-black mt-1">🎲 {state.rolls} rolls{nextRoll !== null ? ` · +1 in ${nextRoll}m` : ""}</span>
              </button>
              <button onClick={() => { const i = mults.indexOf(m); setMult(mults[(i + 1) % mults.length]); gameAudio.playClickSound(); }}
                className={`w-20 rounded-2xl text-xs font-black flex flex-col items-center justify-center ${m > 1 ? "bg-fuchsia-600" : "bg-slate-950/85"}`}>
                <span className="text-2xl font-black">×{m}</span>multiplier
              </button>
            </div>
            {error && <p className="text-center text-sm font-black text-rose-300">{error}</p>}
          </div>
        </>
      )}

      {sheet && state && (
        <div className="absolute inset-0 z-[100] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" onClick={() => setSheet(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full sm:max-w-md max-h-[88dvh] overflow-y-auto rounded-[2rem] bg-gradient-to-b from-sky-900 to-slate-950 border border-white/15 p-5 space-y-3">
            {sheet === "build" ? (
              <>
                <h2 className="text-center text-2xl font-black">Build {state.info.name}</h2>
                <p className="text-center text-xs text-white/70">Every stage pays <b className="text-emerald-300">{money(state.stageAed)}</b>. Finish all five for <b className="text-emerald-300">{money(state.boardAed)}</b> and the next city.</p>
                {state.info.landmarks.map((name, i) => {
                  const st = state.builds[String(i)] ?? 0, c = state.costs[i];
                  return (
                    <div key={name} className="flex items-center gap-3 rounded-2xl bg-white/5 p-3">
                      <span className="text-2xl">{["🏙️", "🛥️", "🎡", "🛍️", "🏖️"][i]}</span>
                      <span className="flex-1 min-w-0"><span className="block text-sm font-black">{name}</span>
                        <span className="flex gap-1 mt-1">{[0, 1, 2, 3].map((k) => <span key={k} className={`h-2 w-6 rounded-full ${k < st ? "bg-yellow-400" : "bg-white/15"}`} />)}</span></span>
                      {c === null ? <span className="text-xs font-black text-emerald-300">Done ✓</span> : (
                        <button disabled={busy || state.coins < c} onClick={() => void build(i)} className="h-10 px-3 rounded-xl bg-yellow-400 text-slate-950 text-xs font-black disabled:opacity-40">🪙 {c.toLocaleString()}</button>
                      )}
                    </div>
                  );
                })}
                <p className="text-center text-[11px] text-white/50">Board coins come from the tiles you land on. They stay on this board.</p>
              </>
            ) : (
              <>
                <p className="text-center text-5xl">🎲</p>
                <h2 className="text-center text-2xl font-black">{state.rolls < m ? "Out of rolls" : "More rolls"}</h2>
                <p className="text-center text-sm text-white/70">A free roll comes back every {DB.rolls.regenMinutes} minutes (up to {DB.rolls.max}). Or get more now:</p>
                {DB.packs.map((p) => (
                  <button key={p.id} disabled={busy || state.balance < p.aed} onClick={() => void buy(p.id)} className="w-full flex items-center justify-between rounded-2xl bg-white/10 p-3 disabled:opacity-40">
                    <span className="text-left"><span className="block text-lg font-black">🎲 {p.rolls} rolls</span>{"tag" in p && p.tag && <span className="text-[11px] font-black text-yellow-300">{p.tag}</span>}</span>
                    <span className="rounded-xl bg-yellow-400 text-slate-950 px-3 py-2 text-sm font-black">{money(p.aed)}</span>
                  </button>
                ))}
                {state.balance < DB.packs[0].aed && <a href="/wallet" className="block text-center rounded-2xl bg-emerald-500 text-emerald-950 py-3 text-sm font-black">💳 Get AED</a>}
              </>
            )}
            {error && <p className="text-center text-sm font-black text-rose-300">{error}</p>}
          </div>
        </div>
      )}

      {done && (
        <div className="absolute inset-0 z-[110] bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-[2rem] bg-gradient-to-b from-yellow-500 to-amber-700 p-6 text-center space-y-3 text-amber-950">
            <p className="text-6xl">🏆</p>
            <h2 className="text-2xl font-black">{done.finished} finished!</h2>
            <p className="text-3xl font-black">+{money(done.boardAed + done.aed)}</p>
            <p className="text-sm font-bold">Next city: {done.state.info.name}</p>
            <button onClick={() => { setDone(null); live.current.pos = 0; }} className="w-full h-14 rounded-2xl bg-amber-950 text-yellow-300 text-lg font-black">On to {done.state.info.name} ▶</button>
          </div>
        </div>
      )}
    </main>
  );
}
