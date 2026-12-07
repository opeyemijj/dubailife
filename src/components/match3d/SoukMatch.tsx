"use client";

// Gold Souk Match: a 3D match-3 on a jeweller's tray in the souk (the rules: src/lib/matchBoard.ts). Swipe (or tap two)
// neighbouring pieces to line up three or more: gold coins, pearls, rubies, emeralds, sapphires, amethysts. Four make a
// rocket, an L or T a bomb, five a colour bomb. Meet the level's goals before the moves run out. A swap that matches
// nothing is a wasted swap and costs money. The money is the level game's (src/lib/levelGames.ts, LevelShell).

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import { canvasQuality } from "@/lib/device";
import { useMoney } from "@/lib/money";
import { LG } from "@/lib/levelGames";
import { COLS, MATCH_AREAS, MatchGame, ROWS, matchLevel, matchStars, type Cell, type Goal, type MatchLevel } from "@/lib/matchBoard";
import { LevelShell, type PlayProps } from "@/components/levelgames/LevelShell";
import type { Tone } from "@/components/levelgames/LevelUI";
import { gameAudio } from "@/utils/gameAudio";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";

const G = LG.games.match;
const TONE: Tone = { panel: "from-amber-800 to-stone-950", accent: "bg-yellow-400", accentText: "text-amber-950", node: "bg-amber-600 text-white" };
export const GEMS = [
  { name: "Gold coins", icon: "🪙", color: "#facc15" },
  { name: "Pearls", icon: "⚪", color: "#f8fafc" },
  { name: "Rubies", icon: "🔴", color: "#e11d48" },
  { name: "Emeralds", icon: "🟢", color: "#16a34a" },
  { name: "Sapphires", icon: "🔵", color: "#2563eb" },
  { name: "Amethysts", icon: "🟣", color: "#9333ea" },
];
const goalIcon = (g: Goal) => (g.kind === "crate" ? "📦" : g.kind === "sand" ? "🏜️" : GEMS[g.kind as number].icon);
const goalName = (g: Goal) => (g.kind === "crate" ? "spice crates" : g.kind === "sand" ? "sand tiles" : GEMS[g.kind as number].name.toLowerCase());
const px = (x: number) => x - COLS / 2 + 0.5, pz = (y: number) => y - ROWS / 2 + 0.5;
const STEP_MS = 280;

// ---------------------------------------------------------------- the pieces

function GemShape({ k }: { k: number }) {
  const c = GEMS[k]?.color ?? "#fff";
  const m = (flat = true, metal = 0.25) => <meshStandardMaterial color={c} emissive={c} emissiveIntensity={0.28} metalness={metal} roughness={0.18} flatShading={flat} />;
  if (k === 0) return <group><mesh><cylinderGeometry args={[0.38, 0.38, 0.12, 26]} />{m(false, 0.55)}</mesh><mesh position={[0, 0.065, 0]}><cylinderGeometry args={[0.26, 0.26, 0.02, 22]} /><meshStandardMaterial color="#fde047" emissive="#facc15" emissiveIntensity={0.5} /></mesh></group>;
  if (k === 1) return <mesh><sphereGeometry args={[0.34, 24, 18]} /><meshStandardMaterial color={c} emissive="#e2e8f0" emissiveIntensity={0.25} roughness={0.12} metalness={0.15} /></mesh>;
  if (k === 2) return <mesh><octahedronGeometry args={[0.4]} />{m()}</mesh>;
  if (k === 3) return <mesh rotation={[0.6, 0.6, 0]}><boxGeometry args={[0.44, 0.44, 0.44]} />{m()}</mesh>;
  if (k === 4) return <mesh><icosahedronGeometry args={[0.38]} />{m()}</mesh>;
  return <mesh><dodecahedronGeometry args={[0.37]} />{m()}</mesh>;
}

function Piece({ c, target, born, dying, hint, selected }: { c: Cell; target: [number, number]; born: number; dying: boolean; hint: boolean; selected: boolean }) {
  const g = useRef<THREE.Group>(null);
  const start = useRef<[number, number] | null>(null);
  useFrame((st, raw) => {
    const o = g.current; if (!o) return;
    const dt = Math.min(raw, 0.05);
    if (!start.current) { start.current = [target[0], target[1] - born]; o.position.set(px(target[0]), 0.3, pz(target[1] - born)); }
    const tx = px(target[0]), tz = pz(target[1]);
    o.position.x += (tx - o.position.x) * Math.min(1, dt * 14);
    o.position.z += (tz - o.position.z) * Math.min(1, dt * 14);
    const want = dying ? 0.01 : selected ? 1.18 : 1;
    const s = o.scale.x + (want - o.scale.x) * Math.min(1, dt * (dying ? 16 : 12));
    o.scale.setScalar(s);
    o.position.y = 0.3 + (hint ? Math.abs(Math.sin(st.clock.elapsedTime * 6)) * 0.18 : 0) + (selected ? 0.12 : 0);
    if (c.k >= 0) o.rotation.y += dt * (c.sp === "color" ? 2.5 : 0.4);
  });
  return (
    <group ref={g}>
      {c.k === -2 ? (
        <group>
          <mesh><boxGeometry args={[0.82, 0.55, 0.82]} /><meshStandardMaterial color={c.hp && c.hp > 1 ? "#78350f" : "#b45309"} roughness={0.9} /></mesh>
          {[-0.2, 0.2].map((x) => <mesh key={x} position={[x, 0.28, 0]}><boxGeometry args={[0.08, 0.02, 0.84]} /><meshStandardMaterial color="#451a03" /></mesh>)}
          <mesh position={[0, 0.29, 0]}><boxGeometry args={[0.3, 0.02, 0.3]} /><meshStandardMaterial color="#ea580c" /></mesh>
        </group>
      ) : c.sp === "color" ? (
        <group>
          <mesh><sphereGeometry args={[0.32, 22, 16]} /><meshStandardMaterial color="#ffffff" emissive="#f0abfc" emissiveIntensity={0.8} metalness={0.4} roughness={0.1} /></mesh>
          {[0, 1, 2].map((i) => <mesh key={i} rotation={[i * 1.05, i * 0.7, 0]}><torusGeometry args={[0.38, 0.03, 8, 30]} /><meshStandardMaterial color={GEMS[i * 2].color} emissive={GEMS[i * 2].color} emissiveIntensity={0.6} /></mesh>)}
        </group>
      ) : (
        <group>
          <GemShape k={c.k} />
          {(c.sp === "row" || c.sp === "col") && <mesh rotation={[0, c.sp === "col" ? Math.PI / 2 : 0, 0]}><boxGeometry args={[0.8, 0.06, 0.08]} /><meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={1} /></mesh>}
          {c.sp === "bomb" && <mesh rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.36, 0.05, 8, 26]} /><meshStandardMaterial color="#fb923c" emissive="#f97316" emissiveIntensity={1} /></mesh>}
        </group>
      )}
    </group>
  );
}

function Tray({ L, sand }: { L: MatchLevel; sand: boolean[][] }) {
  void L;
  return (
    <group>
      <mesh position={[0, -0.12, 0]}><boxGeometry args={[COLS + 0.6, 0.2, ROWS + 0.6]} /><meshStandardMaterial color="#7c2d12" roughness={0.7} /></mesh>
      <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[COLS, ROWS]} /><meshStandardMaterial color="#3b1f0e" roughness={0.9} /></mesh>
      {Array.from({ length: ROWS }, (_, y) => Array.from({ length: COLS }, (_, x) => (x + y) % 2 === 0 ? (
        <mesh key={`${x},${y}`} position={[px(x), 0, pz(y)]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[1, 1]} /><meshStandardMaterial color="#5b3417" /></mesh>
      ) : null))}
      {sand.map((row, y) => row.map((v, x) => v ? <mesh key={`s${x},${y}`} position={[px(x), 0.012, pz(y)]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[0.94, 0.94]} /><meshStandardMaterial color="#e9c46a" roughness={1} /></mesh> : null))}
      {/* The souk around the tray: lamps and cloth */}
      <mesh position={[0, -0.25, 0]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[40, 40]} /><meshStandardMaterial color="#451a03" /></mesh>
      {[[-COLS / 2 - 1.2, -ROWS / 2], [COLS / 2 + 1.2, -ROWS / 2], [-COLS / 2 - 1.2, ROWS / 2], [COLS / 2 + 1.2, ROWS / 2]].map(([x, z], i) => (
        <group key={i} position={[x, 0.6, z]}>
          <mesh><sphereGeometry args={[0.35, 14, 10]} /><meshStandardMaterial color={["#f59e0b", "#ef4444", "#22c55e", "#3b82f6"][i]} emissive={["#f59e0b", "#ef4444", "#22c55e", "#3b82f6"][i]} emissiveIntensity={1.2} /></mesh>
          <pointLight intensity={3} distance={6} color={["#fbbf24", "#f87171", "#4ade80", "#60a5fa"][i]} />
        </group>
      ))}
    </group>
  );
}

function Camera() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  useFrame(() => {
    const aspect = size.width / Math.max(1, size.height), tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const d = Math.max((COLS / 2 + 0.5) / (tan * aspect), (ROWS / 2 + 2.3) / tan);
    camera.position.set(0, d * 0.97, d * 0.24 + 0.8);
    camera.lookAt(0, 0, 0.8);
  });
  return null;
}

// ---------------------------------------------------------------- playing a level

interface Shown { cells: Cell[]; dying: Cell[]; born: Record<number, number> }

function MatchPlay({ run, continues, paused, stuck, won, quit }: PlayProps) {
  const money = useMoney();
  const L = useMemo(() => matchLevel(run.level), [run.level]);
  const quality = useMemo(() => canvasQuality(), []);
  const game = useRef<MatchGame | null>(null);
  if (!game.current) game.current = new MatchGame(L, run.boosters.includes("bomb") ? 2 : 0);
  const [shown, setShown] = useState<Shown>(() => ({ cells: game.current!.cells(), dying: [], born: Object.fromEntries(game.current!.cells().map((c) => [c.id, ROWS + 1])) }));
  const [sand, setSand] = useState(() => game.current!.sand.map((r) => [...r]));
  const [used, setUsed] = useState(0);
  const [mistakes, setMistakes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [hint, setHint] = useState<number[] | null>(null);
  const [hammers, setHammers] = useState(run.boosters.includes("hammer") ? 1 : 0);
  const [hammering, setHammering] = useState(false);
  const [toast, setToast] = useState<{ text: string; bad: boolean; n: number } | null>(null);
  const [progress, setProgress] = useState<number[]>(() => L.goals.map(() => 0));
  const ended = useRef(false);
  const limit = L.moves + (run.boosters.includes("moves5") ? 5 : 0) + continues * LG.continues.moves;
  const left = Math.max(0, limit - used);
  const swapCost = run.paid ? run.mistake : 0;
  const say = (text: string, bad: boolean) => setToast({ text, bad, n: Date.now() });
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 1300); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { ended.current = false; }, [continues]);
  // Development only: the dev page's tests read and steer the game.
  useEffect(() => { (window as unknown as { __MATCH: unknown }).__MATCH = { game, L, swap: (a: number, b: number, c: number, d: number) => trySwap(a, b, c, d), left, used }; });
  // A hint after a few quiet seconds.
  useEffect(() => {
    if (busy || paused) return;
    const t = setTimeout(() => setHint(game.current?.hasMove() ?? null), 7000);
    return () => { clearTimeout(t); setHint(null); };
  }, [busy, paused, used, shown]);

  const play = async (steps: ReturnType<MatchGame["swap"]>["steps"]) => {
    const g = game.current!;
    let combo = 0;
    for (const s of steps) {
      combo++;
      const before = new Map(shown.cells.map((c) => [c.id, c]));
      const after = s.after.length ? s.after : g.cells();
      const born: Record<number, number> = {};
      const afterIds = new Set(after.map((c) => c.id));
      // New pieces drop in from above their column.
      const fresh = after.filter((c) => !before.has(c.id));
      for (const c of fresh) born[c.id] = ROWS - c.y + 1 + fresh.filter((o) => o.x === c.x).length * 0.2;
      setShown((sh) => ({ cells: after, dying: sh.cells.filter((c) => !afterIds.has(c.id)), born: { ...sh.born, ...born } }));
      setSand(g.sand.map((r) => [...r]));
      setProgress(g.progress(L.goals));
      if (s.made.length) gameAudio.sfx("levelup"); else gameAudio.sfx(combo > 2 ? "lines3" : combo > 1 ? "lines2" : "lines1");
      if (combo === 3) say("Great!", false); if (combo === 5) say("Amazing! ✨", false);
      await new Promise((r) => setTimeout(r, STEP_MS));
    }
    setShown((sh) => ({ ...sh, dying: [] }));
  };
  const after = (usedNow: number) => {
    const g = game.current!;
    if (ended.current) return;
    if (g.done(L.goals)) { ended.current = true; const ml = limit - usedNow; setTimeout(() => won(matchStars(ml), mistakesRef.current), 600); return; }
    if (usedNow >= limit) { ended.current = true; setTimeout(() => stuck(mistakesRef.current), 500); }
  };
  const mistakesRef = useRef(0);
  useEffect(() => { mistakesRef.current = mistakes; }, [mistakes]);

  async function trySwap(ax: number, ay: number, bx: number, by: number) {
    if (busy || paused || ended.current) return;
    const g = game.current!;
    setSel(null); setHint(null);
    const r = g.swap(ax, ay, bx, by);
    if (!r.ok) {
      // Wasted: the pieces swap and come back, and it costs money.
      const a = shown.cells.find((c) => c.x === ax && c.y === ay), b = shown.cells.find((c) => c.x === bx && c.y === by);
      if (!a || !b || a.k < 0 || b.k < 0) return;
      setBusy(true);
      setShown((sh) => ({ ...sh, cells: sh.cells.map((c) => (c.id === a.id ? { ...c, x: bx, y: by } : c.id === b.id ? { ...c, x: ax, y: ay } : c)) }));
      gameAudio.sfx("error");
      mistakesRef.current += 1; setMistakes((m) => m + 1);
      say(swapCost ? `Wasted swap −${money(swapCost)}` : "No match there", true);
      if (navigator.vibrate) navigator.vibrate(40);
      await new Promise((res) => setTimeout(res, 230));
      setShown((sh) => ({ ...sh, cells: sh.cells.map((c) => (c.id === a.id ? { ...c, x: ax, y: ay } : c.id === b.id ? { ...c, x: bx, y: by } : c)) }));
      await new Promise((res) => setTimeout(res, 200));
      setBusy(false);
      return;
    }
    setBusy(true);
    const u = used + 1; setUsed(u);
    // First the two swap places, then the matches clear.
    setShown((sh) => ({ ...sh, cells: sh.cells.map((c) => (c.x === ax && c.y === ay ? { ...c, x: bx, y: by } : c.x === bx && c.y === by ? { ...c, x: ax, y: ay } : c)) }));
    await new Promise((res) => setTimeout(res, 170));
    await play(r.steps);
    setBusy(false);
    after(u);
  }
  const smash = async (x: number, y: number) => {
    if (busy || paused || ended.current) return;
    setHammering(false); setHammers((n) => n - 1); setBusy(true);
    gameAudio.sfx("punchHeavy");
    await play(game.current!.smash(x, y));
    setBusy(false);
    after(used);
  };

  // Swipe or tap: the board's cell under the finger.
  const down = useRef<{ x: number; y: number; sx: number; sy: number } | null>(null);
  const cellAt = (e: ThreeEvent<PointerEvent>): [number, number] => [Math.floor(e.point.x + COLS / 2), Math.floor(e.point.z + ROWS / 2)];
  const onDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const [x, y] = cellAt(e);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return;
    if (hammering) { void smash(x, y); return; }
    down.current = { x, y, sx: e.nativeEvent.clientX, sy: e.nativeEvent.clientY };
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = down.current; if (!d) return;
      const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
      if (Math.hypot(dx, dy) < 22) return;
      down.current = null;
      const [tx, ty] = Math.abs(dx) > Math.abs(dy) ? [d.x + Math.sign(dx), d.y] : [d.x, d.y + Math.sign(dy)];
      if (tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS) void trySwap(d.x, d.y, tx, ty);
    };
    const up = () => {
      const d = down.current; if (!d) return;
      down.current = null;
      // A tap: pick it, or swap with the one already picked.
      setSel((s) => {
        if (s && Math.abs(s[0] - d.x) + Math.abs(s[1] - d.y) === 1) { void trySwap(s[0], s[1], d.x, d.y); return null; }
        gameAudio.playClickSound();
        return s && s[0] === d.x && s[1] === d.y ? null : [d.x, d.y];
      });
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  });

  const ml = left, stars = matchStars(ml);
  const rewardNow = run.paid ? Math.round(run.reward * G.starsX[stars - 1] * (run.replay ? G.replayX : 1)) : 0;
  const hintIds = hint ? shown.cells.filter((c) => (c.x === hint[0] && c.y === hint[1]) || (c.x === hint[2] && c.y === hint[3])).map((c) => c.id) : [];

  return (
    <div className="absolute inset-0">
      <Canvas frameloop="demand" dpr={quality.dpr} camera={{ fov: 42, near: 0.1, far: 100, position: [0, 14, 4] }} gl={{ powerPreference: quality.powerPreference, antialias: quality.antialias }}><AdaptiveFrames idle={60} />
        <color attach="background" args={["#1c0f07"]} />
        <ambientLight intensity={0.65} />
        <directionalLight position={[3, 10, 6]} intensity={1.5} />
        <Camera />
        <Tray L={L} sand={sand} />
        <mesh position={[0, 0.3, 0]} rotation={[-Math.PI / 2, 0, 0]} onPointerDown={onDown}><planeGeometry args={[COLS, ROWS]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
        {shown.cells.map((c) => <Piece key={c.id} c={c} target={[c.x, c.y]} born={shown.born[c.id] ?? 0} dying={false} hint={hintIds.includes(c.id)} selected={!!sel && sel[0] === c.x && sel[1] === c.y} />)}
        {shown.dying.map((c) => <Piece key={`d${c.id}`} c={c} target={[c.x, c.y]} born={0} dying hint={false} selected={false} />)}
      </Canvas>
      <div className="absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 flex items-start gap-2 pointer-events-none">
        <div className="flex-1 max-w-md rounded-2xl bg-stone-950/80 px-3 py-2">
          <div className="flex items-center justify-between text-xs font-black"><span>💎 Level {run.level} · {L.area}</span><span>{"⭐".repeat(stars)}</span></div>
          <div className="mt-1 flex items-center gap-3">
            <span className="text-center"><span className={`block text-3xl font-black tabular-nums leading-none ${left <= 3 ? "text-rose-300 animate-pulse" : ""}`}>{left}</span><span className="text-[10px] font-bold text-white/60">moves</span></span>
            <div className="flex-1 flex flex-wrap gap-1.5">
              {L.goals.map((g, i) => {
                const done = progress[i] >= g.need;
                return <span key={i} title={goalName(g)} className={`rounded-xl px-2 py-1 text-sm font-black ${done ? "bg-emerald-500/30 text-emerald-200" : "bg-white/10"}`}>{goalIcon(g)} {done ? "✓" : `${g.need - progress[i]}`}</span>;
              })}
            </div>
          </div>
          {run.paid && (
            <div className="mt-1 flex justify-between text-[11px] font-black">
              <span className="text-rose-300">{mistakes ? `${mistakes} wasted · −${money(mistakes * swapCost)}` : "No wasted swaps 👌"}</span>
              <span className="text-emerald-300">Win: +{money(rewardNow)}</span>
            </div>
          )}
        </div>
        <button onClick={() => quit(mistakesRef.current)} className="pointer-events-auto rounded-full bg-black/60 px-3 py-2 text-xs font-black">Give up</button>
      </div>
      {toast && <p key={toast.n} className={`absolute z-[80] top-[24%] inset-x-0 text-center pointer-events-none text-2xl font-black drop-shadow animate-[nyPop_0.4s_ease-out] ${toast.bad ? "text-rose-400" : "text-yellow-300"}`}>{toast.text}</p>}
      <div className="absolute z-[80] inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] flex flex-col items-center gap-2 pointer-events-none">
        {hammers > 0 && <button onClick={() => setHammering((v) => !v)} className={`pointer-events-auto rounded-2xl px-4 py-3 text-sm font-black shadow-xl ${hammering ? "bg-yellow-400 text-amber-950 animate-pulse" : "bg-stone-950/85"}`}>🔨 {hammering ? "Tap a piece to smash it" : `Hammer (${hammers})`}</button>}
        <p className="rounded-full bg-stone-950/70 px-3 py-1 text-xs font-bold">Swipe two neighbours to line up 3 or more.</p>
      </div>
    </div>
  );
}

export function SoukMatch({ onClose, demo }: { onClose: () => void; demo?: { level: number } }) {
  return (
    <LevelShell game="match" title={G.name} icon="💎" tone={TONE} areas={MATCH_AREAS} demo={demo} onClose={onClose} Play={MatchPlay}
      describe={(n) => { const L = matchLevel(n); return `${L.area} · ${L.moves} moves · ${L.goals.map((g) => `${goalIcon(g)} ${g.need} ${goalName(g)}`).join(" · ")}`; }}
      rules={["💎 Swipe two neighbouring pieces to line up 3 or more of a kind.", "🚀 4 in a line make a rocket, an L or T a bomb, 5 a colour bomb.", "💸 A swap that matches nothing is wasted and costs money.", "⭐⭐⭐ with 5 or more moves to spare."]} />
  );
}
