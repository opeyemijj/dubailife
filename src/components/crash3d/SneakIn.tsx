"use client";
/* eslint-disable react-hooks/immutability -- the frame loop moves the game's live state, as in every scene here */

// Sneak In: crashing a friend's party is a 3D stealth game (Dubai Life's own). It's night at their villa: the party
// glows on the terrace at the far end of the garden, and you start at the gate. Bouncers patrol with flashlight cones;
// stand in one and the "spotted" meter fills; fill it and you're thrown out. Hedges, palms and the cabana hide you; the
// pool is in the way. Sneaking is quiet; running (stick pushed to the rim, or Shift) is loud: guards nearby turn to look.
// Every shield the friend has up is another guard. Party favours (💸) on the way pay a little extra. Make it to the party
// and the server (crash_finish) gives you the usual share of their cash.

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { Suspense } from "react";
import { CitizenAvatar } from "@/components/avatar/CitizenAvatar";
import { ROSTER, type AvatarLookProps } from "@/components/avatar/roster";
import { MoveStick, type Controls } from "@/components/street/StreetWorld";
import { useCitizen } from "@/lib/citizenStore";
import { canvasQuality } from "@/lib/device";
import { supabase } from "@/lib/supabase/client";
import { useMoney } from "@/lib/money";
import { emitGems } from "@/lib/gems";
import { sendPushNotification } from "@/lib/push/client";
import ENG from "@/data/engagement/engagement.json";
import { gameAudio } from "@/utils/gameAudio";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";

const SN = ENG.crash.sneak;
const R = 0.35, SNEAK = 2.1, RUN = 4.2, RANGE = 5.6, HALF = THREE.MathUtils.degToRad(32), GUARD_SPEED = 1.45, HEAR = 6;
const START: [number, number] = [0, 10], GOAL: [number, number] = [0, -9.2], GOAL_R = 1.6;
const BOUNDS = { x1: -12, x2: 12, z1: -11, z2: 11 };

type Rect = { x1: number; z1: number; x2: number; z2: number; h: number; kind: "hedge" | "cabana" | "wall" };
const POOL: Rect = { x1: -4.5, z1: -3, x2: 4.5, z2: 1, h: 0, kind: "wall" };
const BLOCKS: Rect[] = [
  { x1: -9, z1: 5.5, x2: -4, z2: 6.5, h: 1.6, kind: "hedge" }, { x1: 4, z1: 5.5, x2: 9, z2: 6.5, h: 1.6, kind: "hedge" },
  { x1: -1.5, z1: 3, x2: 1.5, z2: 4, h: 1.6, kind: "hedge" }, { x1: -11, z1: -1, x2: -8, z2: 0, h: 1.6, kind: "hedge" },
  { x1: 7, z1: -6, x2: 10, z2: -3.5, h: 2.6, kind: "cabana" }, { x1: -8, z1: -7, x2: -5.5, z2: -6, h: 1.6, kind: "hedge" },
  { x1: 2.5, z1: -7.5, x2: 5, z2: -6.5, h: 1.6, kind: "hedge" },
];
const PALMS: Array<[number, number]> = [[-6.5, 2.5], [6.5, 2.5], [-10, -4.5], [10, 6], [-3, -5.5], [10.5, -8.5], [-10.5, 8.5]];
const FAVORS: Array<[number, number]> = [[-10, 3], [10, -1], [-6, -9], [6, 8.5], [0, 6.8], [8.5, -9.5]];
// Patrol loops (the first `guards` are used).
const ROUTES: Array<Array<[number, number]>> = [
  [[-7, 1.8], [7, 1.8]],
  [[-6, -4.5], [6, -4.5]],
  [[-10.5, 9], [-10.5, -3]],
  [[10.5, 9], [10.5, -2]],
  [[-3, 8], [3, 8], [3, 5], [-3, 5]],
];

const inRect = (x: number, z: number, r: Rect, pad = 0) => x > r.x1 - pad && x < r.x2 + pad && z > r.z1 - pad && z < r.z2 + pad;
const blocked = (x: number, z: number) =>
  x < BOUNDS.x1 + R || x > BOUNDS.x2 - R || z < BOUNDS.z1 + R || z > BOUNDS.z2 - R ||
  inRect(x, z, POOL, R) || BLOCKS.some((b) => inRect(x, z, b, R)) || PALMS.some(([px, pz]) => Math.hypot(x - px, z - pz) < 0.45 + R);
/** Is the straight line from a to b free of hedges, the cabana and palm trunks (what you can hide behind)? */
function clearView(ax: number, az: number, bx: number, bz: number) {
  const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.25);
  for (let i = 1; i < n; i++) {
    const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    if (BLOCKS.some((b) => inRect(x, z, b)) || PALMS.some(([px, pz]) => Math.hypot(x - px, z - pz) < 0.5)) return false;
  }
  return true;
}

interface Guard { x: number; z: number; face: number; wp: number; wait: number; route: Array<[number, number]>; sees: boolean }
interface Live {
  t: number; x: number; z: number; yaw: number; moving: boolean; running: boolean;
  guards: Guard[]; spotted: number; favors: boolean[]; got: number; state: "play" | "in" | "caught" | "timeout";
}
const lookOf = (i: number): AvatarLookProps => { const r = ROSTER[(i * 11 + 5) % ROSTER.length]; return { gender: r.gender, preset: r.id }; };
const GUARD_LOOK: AvatarLookProps = (() => { const r = ROSTER.find((x) => x.gender === "man") ?? ROSTER[0]; return { gender: r.gender, preset: r.id }; })();

function fresh(guards: number): Live {
  return {
    t: 0, x: START[0], z: START[1], yaw: Math.PI, moving: false, running: false,
    guards: ROUTES.slice(0, guards).map((route, i) => ({ x: route[0][0], z: route[0][1], face: 0, wp: 1 % route.length, wait: i * 0.7, route, sees: false })),
    spotted: 0, favors: FAVORS.map(() => true), got: 0, state: "play",
  };
}

function Garden() {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[26, 24]} /><meshStandardMaterial color="#14532d" /></mesh>
      {/* Stepping-stone path from the gate */}
      {Array.from({ length: 6 }, (_, i) => <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 9.5 - i * 1.1]}><circleGeometry args={[0.35, 12]} /><meshStandardMaterial color="#a8a29e" /></mesh>)}
      {/* The pool, glowing */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, -1]}><planeGeometry args={[POOL.x2 - POOL.x1, POOL.z2 - POOL.z1]} /><meshStandardMaterial color="#0ea5e9" emissive="#0284c7" emissiveIntensity={0.8} /></mesh>
      <pointLight position={[0, 0.6, -1]} intensity={6} distance={8} color="#38bdf8" />
      {BLOCKS.map((b, i) => (
        <mesh key={i} position={[(b.x1 + b.x2) / 2, b.h / 2, (b.z1 + b.z2) / 2]} castShadow>
          <boxGeometry args={[b.x2 - b.x1, b.h, b.z2 - b.z1]} />
          <meshStandardMaterial color={b.kind === "cabana" ? "#f5f5f4" : "#166534"} />
        </mesh>
      ))}
      {PALMS.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position={[0, 1.8, 0]}><cylinderGeometry args={[0.14, 0.22, 3.6, 8]} /><meshStandardMaterial color="#78350f" /></mesh>
          {Array.from({ length: 6 }, (_, k) => { const a = (k / 6) * Math.PI * 2; return <mesh key={k} position={[Math.cos(a) * 0.8, 3.6, Math.sin(a) * 0.8]} rotation={[Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9]}><boxGeometry args={[0.3, 0.05, 1.6]} /><meshStandardMaterial color="#16a34a" /></mesh>; })}
        </group>
      ))}
      {/* Garden walls and the gate */}
      {[[-12.2, 0, 0.4, 22], [12.2, 0, 0.4, 22]].map(([x, z, w, d], i) => <mesh key={i} position={[x, 1, z]}><boxGeometry args={[w, 2, d]} /><meshStandardMaterial color="#d6d3d1" /></mesh>)}
      {[-7, 7].map((x) => <mesh key={x} position={[x, 1, 11.2]}><boxGeometry args={[10, 2, 0.4]} /><meshStandardMaterial color="#d6d3d1" /></mesh>)}
      {[-2, 2].map((x) => <mesh key={x} position={[x, 1.3, 11.2]}><boxGeometry args={[0.5, 2.6, 0.5]} /><meshStandardMaterial color="#a8a29e" /></mesh>)}
      {/* The villa and its terrace, where the party is */}
      <mesh position={[0, 2.5, -12.2]}><boxGeometry args={[24, 5, 1.5]} /><meshStandardMaterial color="#f5f0e6" /></mesh>
      {[-8, -4, 4, 8].map((x) => <mesh key={x} position={[x, 2.6, -11.42]}><boxGeometry args={[1.6, 2, 0.05]} /><meshStandardMaterial color="#fde68a" emissive="#fbbf24" emissiveIntensity={0.9} /></mesh>)}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, -9.8]}><planeGeometry args={[10, 3.2]} /><meshStandardMaterial color="#e7e5e4" /></mesh>
      {Array.from({ length: 12 }, (_, i) => <mesh key={i} position={[-5.5 + i, 3.1 - Math.sin((i / 11) * Math.PI) * 0.5, -8.4]}><sphereGeometry args={[0.1, 8, 6]} /><meshStandardMaterial color={["#f472b6", "#facc15", "#38bdf8", "#a3e635"][i % 4]} emissive={["#f472b6", "#facc15", "#38bdf8", "#a3e635"][i % 4]} emissiveIntensity={1.4} /></mesh>)}
      <mesh position={[3.2, 0.5, -10.6]}><boxGeometry args={[1.6, 1, 0.7]} /><meshStandardMaterial color="#111827" /></mesh>
      <pointLight position={[0, 3, -9.5]} intensity={18} distance={12} color="#f472b6" />
      <pointLight position={[-3, 2.5, -10]} intensity={10} distance={9} color="#facc15" />
    </group>
  );
}

function Cone({ g }: { g: Guard }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
      {/* A flat wedge on the ground: the flashlight's reach. */}
      <circleGeometry args={[RANGE, 24, Math.PI / 2 - HALF, HALF * 2]} />
      <meshBasicMaterial color={g.sees ? "#ef4444" : "#fde047"} transparent opacity={g.sees ? 0.6 : 0.38} depthWrite={false} />
    </mesh>
  );
}

function Scene({ live, controls, keys, look, snap, active }: {
  /** Only while playing: the garden waits behind the start and end screens. */
  active: boolean;
  live: React.RefObject<Live>; controls: React.RefObject<Controls>; keys: React.RefObject<Set<string>>; look: AvatarLookProps; snap: Snap;
}) {
  const camera = useThree((s) => s.camera);
  const me = useRef<THREE.Group>(null);
  const guardRefs = useRef<Array<THREE.Group | null>>([]);
  const favorRefs = useRef<Array<THREE.Group | null>>([]);
  useFrame((_, raw) => {
    const s = live.current, dt = Math.min(raw, 0.05);
    if (!s) return;
    if (active && s.state === "play") {
      s.t += dt;
      const k = keys.current;
      const ix = controls.current.x + (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0);
      const iy = controls.current.y + (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0);
      const len = Math.hypot(ix, iy);
      s.moving = len > 0.08;
      s.running = s.moving && (k.has("shift") || !!controls.current.sprint);
      if (s.moving) {
        const sp = (s.running ? RUN : SNEAK) * Math.min(1, len);
        const vx = (ix / len) * sp, vz = -(iy / len) * sp;
        if (!blocked(s.x + vx * dt, s.z)) s.x += vx * dt;
        if (!blocked(s.x, s.z + vz * dt)) s.z += vz * dt;
        s.yaw = Math.atan2(vx, vz);
      }
      // Party favours.
      FAVORS.forEach(([fx, fz], i) => { if (s.favors[i] && Math.hypot(s.x - fx, s.z - fz) < 0.8) { s.favors[i] = false; s.got++; gameAudio.playCoinSound(); } });
      // Guards: walk their loop, stop to look around at each corner; running nearby makes them turn to you.
      let seen = false;
      for (const g of s.guards) {
        const [tx, tz] = g.route[g.wp];
        const dx = tx - g.x, dz = tz - g.z, d = Math.hypot(dx, dz);
        if (g.wait > 0) { g.wait -= dt; g.face += Math.sin(s.t * 1.8) * dt * 1.2; }
        else if (d < 0.08) { g.wp = (g.wp + 1) % g.route.length; g.wait = 1.3; }
        else { const st = Math.min(d, GUARD_SPEED * dt); g.x += (dx / d) * st; g.z += (dz / d) * st; const diff = ((Math.atan2(dx, dz) - g.face + Math.PI * 3) % (Math.PI * 2)) - Math.PI; g.face += Math.max(-dt * 4, Math.min(dt * 4, diff)); }
        const px = s.x - g.x, pz = s.z - g.z, pd = Math.hypot(px, pz);
        if (s.running && pd < HEAR) { const want = Math.atan2(px, pz); let diff = want - g.face; diff = ((diff + Math.PI * 3) % (Math.PI * 2)) - Math.PI; g.face += diff * Math.min(1, dt * 3); }
        let ang = Math.atan2(px, pz) - g.face; ang = ((ang + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        g.sees = pd < RANGE && Math.abs(ang) < HALF && clearView(g.x, g.z, s.x, s.z);
        if (g.sees) seen = true;
        const ref = guardRefs.current[s.guards.indexOf(g)];
        if (ref) { ref.position.set(g.x, 0, g.z); ref.rotation.y = g.face; }
      }
      // Guards are solid: walk into one and you're pushed aside, not through them.
      for (const g of s.guards) {
        const dx = s.x - g.x, dz = s.z - g.z, d = Math.hypot(dx, dz), min = R + 0.3;
        if (d < min && d > 1e-3) { const px = g.x + (dx / d) * min, pz = g.z + (dz / d) * min; if (!blocked(px, pz)) { s.x = px; s.z = pz; } }
      }
      // Spotted: fills faster up close; drains when you're out of sight.
      const nearest = Math.min(...s.guards.map((g) => (g.sees ? Math.hypot(s.x - g.x, s.z - g.z) : 99)));
      s.spotted = seen ? Math.min(1, s.spotted + dt * (1.1 + (RANGE - nearest) * 0.35)) : Math.max(0, s.spotted - dt * 0.5);
      if (s.spotted >= 1) { s.state = "caught"; gameAudio.playClickSound(); }
      else if (Math.hypot(s.x - GOAL[0], s.z - GOAL[1]) < GOAL_R) { s.state = "in"; gameAudio.playConfirmSound(); }
      else if (s.t >= SN.seconds) s.state = "timeout";
    }
    if (me.current) { me.current.position.set(s.x, 0, s.z); me.current.rotation.y = s.yaw; }
    FAVORS.forEach((_, i) => { const f = favorRefs.current[i]; if (f) { f.visible = s.favors[i]; f.rotation.y += dt * 2; f.position.y = 0.7 + Math.sin(s.t * 3 + i) * 0.1; } });
    camera.position.lerp(new THREE.Vector3(s.x * 0.85, 12.5, s.z + 8.5), Math.min(1, dt * 3));
    camera.lookAt(s.x * 0.9, 0, s.z - 1.5);
  });
  return (
    <>
      <color attach="background" args={["#0b1026"]} />
      <fog attach="fog" args={["#0b1026", 22, 48]} />
      <ambientLight intensity={0.32} color="#93c5fd" />
      <directionalLight position={[-8, 14, 6]} intensity={0.45} color="#c7d2fe" />
      <Garden />
      {FAVORS.map(([x, z], i) => (
        <group key={i} ref={(g) => { favorRefs.current[i] = g; }} position={[x, 0.7, z]}>
          <mesh><boxGeometry args={[0.45, 0.25, 0.04]} /><meshStandardMaterial color="#22c55e" emissive="#16a34a" emissiveIntensity={0.8} /></mesh>
          <pointLight intensity={1.5} distance={2} color="#4ade80" />
        </group>
      ))}
      {/* The goal: the party on the terrace */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[GOAL[0], 0.05, GOAL[1]]}><ringGeometry args={[GOAL_R - 0.25, GOAL_R, 40]} /><meshBasicMaterial color="#f472b6" /></mesh>
      <Suspense fallback={null}>
        {[[-2.5, -10.4], [-1, -10.8], [1.4, -10.3]].map(([x, z], i) => <group key={i} position={[x, 0, z]} rotation={[0, i * 0.6, 0]}><CitizenAvatar look={lookOf(i)} animation="dance" /></group>)}
      </Suspense>
      <group ref={me}><Suspense fallback={null}><CitizenAvatar look={look} animation={snap.moving ? "walk" : "idle"} pace={snap.moving ? (snap.running ? RUN : SNEAK) : undefined} /></Suspense></group>
      {snap.guards.map((g, i) => (
        <group key={i} ref={(r) => { guardRefs.current[i] = r; }} position={[g.x, 0, g.z]}>
          <Suspense fallback={null}><CitizenAvatar look={GUARD_LOOK} animation={g.walking ? "walk" : "idle"} pace={g.walking ? GUARD_SPEED : undefined} /></Suspense>
          <Cone g={g} />
          <pointLight position={[0, 1.4, 0.6]} intensity={3} distance={6} color="#fef08a" />
        </group>
      ))}
    </>
  );
}

interface Snap { t: number; spotted: number; got: number; moving: boolean; running: boolean; state: Live["state"]; guards: Array<Guard & { walking: boolean }> }
const snapOf = (s: Live): Snap => ({ t: s.t, spotted: s.spotted, got: s.got, moving: s.moving, running: s.running, state: s.state, guards: s.guards.map((g) => ({ ...g, walking: g.wait <= 0 })) });

export function SneakIn({ targetId, targetName, onClose, demo }: {
  targetId: string; targetName: string; onClose: () => void;
  /** Development only (/dev/sneak): play without the server; this many guards. */
  demo?: { guards: number };
}) {
  const { citizen } = useCitizen();
  const money = useMoney();
  const quality = useMemo(() => canvasQuality(), []);
  const [phase, setPhase] = useState<"ready" | "play" | "done">("ready");
  const [run, setRun] = useState<{ id: number; guards: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ success: boolean; amount: number; favorAed: number } | null>(null);
  const live = useRef<Live>(fresh(demo?.guards ?? SN.baseGuards));
  const controls = useRef<Controls>({ x: 0, y: 0 });
  const keys = useRef<Set<string>>(new Set());
  const [snap, setSnap] = useState<Snap>(() => snapOf(fresh(demo?.guards ?? SN.baseGuards)));
  useEffect(() => { if (demo) (window as unknown as { __SN: unknown }).__SN = { live }; });
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current.add(e.key.toLowerCase());
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    window.addEventListener("keydown", down); window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);
  useEffect(() => {
    if (phase !== "play") return;
    const t = setInterval(() => setSnap(snapOf(live.current)), 100);
    return () => clearInterval(t);
  }, [phase]);

  const start = async () => {
    setError(null);
    let guards = demo?.guards ?? SN.baseGuards, id = 0;
    if (!demo) {
      const { data, error: e } = await supabase().rpc("crash_start", { p_target: targetId });
      if (e || !data) { setError(/crashed_today/.test(e?.message ?? "") ? "You already tried to crash their party today." : /target_tired/.test(e?.message ?? "") ? "They've been crashed enough today. Try tomorrow." : /friends_only/.test(e?.message ?? "") ? "You can only crash friends' parties." : "Couldn't start. Try again."); return; }
      guards = (data as { guards: number }).guards; id = (data as { run: number }).run;
    }
    setRun({ id, guards });
    live.current = fresh(guards);
    setSnap(snapOf(live.current));
    setPhase("play");
    gameAudio.playConfirmSound();
  };

  // The run ends: in, caught or out of time.
  const sent = useRef(false);
  useEffect(() => {
    if (phase !== "play" || snap.state === "play" || sent.current) return;
    sent.current = true;
    const s = live.current, success = s.state === "in";
    const finish = demo ? Promise.resolve({ data: { success, amount: 0, favorAed: 0 }, error: null })
      : supabase().rpc("crash_finish", { p_run: run?.id, p_success: success, p_favors: s.got });
    void Promise.resolve(finish).then(({ data, error: e }) => {
      sent.current = false;
      if (e) setError("Couldn't save that.");
      const r = (data as { success: boolean; amount: number; favorAed: number }) ?? { success: false, amount: 0, favorAed: 0 };
      setResult(r);
      if (!demo) {
        const me = citizen?.username ?? "someone";
        void sendPushNotification(targetId, r.success
          ? { title: "🥧 Your party got crashed!", body: `@${me} sneaked past your security${r.amount ? ` and took AED ${r.amount.toLocaleString()}` : ""}. Crash back?`, url: `/u/${me}`, tag: `eng-crash-${me}` }
          : { title: "🛡️ Your security caught a party crasher", body: `@${me} tried to sneak into your party and got thrown out.`, url: `/u/${me}`, tag: `eng-crash-${me}` });
        emitGems();
      }
      setTimeout(() => setPhase("done"), 1200);
    });
  }, [snap.state, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const left = Math.max(0, Math.ceil(SN.seconds - snap.t));
  return (
    <main className="fixed inset-0 z-[70] bg-slate-950 select-none touch-none text-white">
      <Canvas frameloop="demand" dpr={quality.dpr} shadows camera={{ position: [0, 12.5, 18.5], fov: 55, near: 0.1, far: 120 }} gl={{ powerPreference: quality.powerPreference, antialias: quality.antialias }}><AdaptiveFrames idle={60} />
        <Scene active={phase === "play"} live={live} controls={controls} keys={keys} look={citizen?.look ?? { gender: "woman" }} snap={snap} />
      </Canvas>
      {phase === "play" && (
        <>
          <div className="absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 flex items-start gap-2 pointer-events-none">
            <div className="rounded-2xl bg-black/65 px-3 py-2 flex-1">
              <div className="flex justify-between text-xs font-black"><span>🥧 Crash @{targetName}&apos;s party</span><span className="tabular-nums">⏱ {left}s</span></div>
              <div className="mt-1 flex items-center gap-2"><span className="text-lg">{snap.spotted > 0.05 ? "👀" : "🤫"}</span>
                <div className="flex-1 h-2.5 rounded-full bg-white/15 overflow-hidden"><div className={`h-full ${snap.spotted > 0.6 ? "bg-rose-500" : "bg-amber-400"}`} style={{ width: `${snap.spotted * 100}%` }} /></div>
              </div>
              <p className="mt-1 text-[11px] font-bold text-white/70">{snap.running ? "🏃 Running: guards can hear you!" : "Sneak to the party on the terrace. Stay out of the flashlights."} · 💸 {snap.got}</p>
            </div>
          </div>
          <div className="absolute z-[80] left-3 bottom-[max(1rem,env(safe-area-inset-bottom))]"><MoveStick controls={controls} /></div>
          {snap.state === "caught" && <p className="absolute z-[80] top-1/3 inset-x-0 text-center text-4xl font-black text-rose-400 drop-shadow-lg">Busted!</p>}
          {snap.state === "in" && <p className="absolute z-[80] top-1/3 inset-x-0 text-center text-4xl font-black text-pink-300 drop-shadow-lg">You&apos;re in! 🎉</p>}
        </>
      )}
      {phase === "ready" && (
        <Panel>
          <p className="text-center text-5xl">🥧</p>
          <h1 className="text-center text-2xl font-black">Crash @{targetName}&apos;s party</h1>
          <p className="text-center text-sm text-white/70">Sneak from the gate to the party on the terrace in {SN.seconds} seconds. Their shields are extra guards tonight.</p>
          <ul className="text-xs text-white/70 space-y-1 rounded-2xl bg-white/5 p-3">
            <li>🔦 Stay out of the guards&apos; flashlight cones: the 👀 meter fills while they see you.</li>
            <li>🌴 Hide behind hedges, palms and the cabana.</li>
            <li>🏃 Running is fast but loud: guards nearby turn round.</li>
            <li>💸 Pick up party favours on the way: {money(SN.favorAed)} each.</li>
            <li>🎉 Make it in and you take {ENG.crash.pctOfCash}% of their cash (up to {money(ENG.crash.maxAed)}). Caught, you get nothing, and they hear about it.</li>
          </ul>
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
          <button onClick={() => void start()} className="w-full h-14 rounded-2xl bg-gradient-to-r from-orange-500 to-rose-600 text-lg font-black">Sneak in ▶</button>
          <button onClick={onClose} className="w-full text-sm font-bold text-white/50">Not now</button>
        </Panel>
      )}
      {phase === "done" && result && (
        <Panel>
          <p className="text-center text-5xl">{result.success ? "🎉" : "🚫"}</p>
          <h2 className="text-center text-2xl font-black">{result.success ? `You crashed @${targetName}'s party!` : "Busted! Security threw you out."}</h2>
          {result.success && <p className="text-center text-lg font-black text-amber-300">{result.amount ? `+${money(result.amount, true)}` : "Their wallet was empty, but you made it in."}</p>}
          {result.favorAed > 0 && <p className="text-center text-sm font-bold text-emerald-300">+{money(result.favorAed)} in party favours</p>}
          {!result.success && <p className="text-center text-sm text-white/60">You can try another friend&apos;s party, or this one again tomorrow.</p>}
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
          <button onClick={onClose} className="w-full h-12 rounded-2xl bg-white text-slate-950 font-black">Done</button>
        </Panel>
      )}
    </main>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-[100] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
      <div className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-[2rem] bg-gradient-to-b from-indigo-950 to-slate-950 border border-pink-500/30 p-5 space-y-3 shadow-2xl">{children}</div>
    </div>
  );
}
