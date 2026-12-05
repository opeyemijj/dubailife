"use client";
/* eslint-disable react-hooks/immutability -- the frame loop moves the game's live state, as in every scene here */

// Kitchen Rush: Dubai Life's own time-management cooking game, one engine for every fast-food kitchen (KFC,
// McDonald's: src/data/games/kitchens.json). You work behind the counter: customers come in from the street and wait
// with their order and a patience bar; you cook at the stations (fryer, grill, drinks…), put dishes together (a patty
// on a bun, chicken in a bucket) and carry them over. Food left too long burns. Quick service earns tips and combos.
// Each level is a timed shift with a coin target (1–3 stars); levels add dishes, customers and bigger orders. The money
// is the level games' (src/lib/levelGames.ts, LevelShell): a paid level costs its entry, pays out when you make the
// target, and every burnt dish or customer who walks out is a mistake that costs AED.
//
// Like every scene here, it moves three.js objects frame by frame, outside React's render; the HUD reads a snapshot.

import { Suspense, useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { CitizenAvatar } from "@/components/avatar/CitizenAvatar";
import { ROSTER, type AvatarLookProps } from "@/components/avatar/roster";
import { MoveStick, type Controls } from "@/components/street/StreetWorld";
import { ActionSpots, Sign } from "@/components/fly/AirportWalk";
import { LevelShell, type PlayProps } from "@/components/levelgames/LevelShell";
import type { Tone } from "@/components/levelgames/LevelUI";
import type { PuzzleGame } from "@/lib/levelGames";
import { useCitizen } from "@/lib/citizenStore";
import { canvasQuality } from "@/lib/device";
import { useMoney } from "@/lib/money";
import { gameAudio } from "@/utils/gameAudio";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";
import KITCHENS from "@/data/games/kitchens.json";

export type KitchenId = keyof typeof KITCHENS.kitchens;
interface ItemDef { name: string; icon: string; dish?: boolean; coins?: number; from?: number; mesh: string; color?: string }
interface StationDef { id: string; label: string; icon: string; kind: "cook" | "source" | "add" | "bin"; makes?: string; secs?: number; burns?: boolean; adds?: Array<{ from: string; to: string }>; from: number; look: string }
interface Colors { wall: string; stripe: string; counter: string; top: string; floor: string; light: string; bg: string; accent: string }
interface KitchenDef { name: string; game: string; place: string; icon: string; sign: string; tagline: string; colors: Colors; areas: string[]; items: Record<string, ItemDef>; stations: StationDef[] }
export const KITCHEN = KITCHENS.kitchens as unknown as Record<KitchenId, KitchenDef>;
const LV = KITCHENS.levels, SH = KITCHENS.shift;

// Used only inside the frame loop and handlers.
const rnd = () => Math.random();

const ST_Z = -4.0, ST_FRONT = -3.05, COUNTER_Z = 1.0, SPOTS = [-3.3, 0, 3.3], SPOT_Z = 2.15, DOOR: [number, number] = [6.8, 5.5];
const SLOTS = 6, POPS = 4;
const MIN_X = -5.6, MAX_X = 5.6, MIN_Z = -3.2, MAX_Z = 0.25, SPEED = 3.8;

/** A level's shift: how long, how busy, how patient, the coin target, and what's on the menu. */
export function levelOf(k: KitchenDef, n: number) {
  const i = n - 1;
  return {
    seconds: Math.min(SH.maxSeconds, Math.round(SH.baseSeconds + SH.perLevel * i)),
    spawn: Math.max(LV.spawnMin, LV.spawnStart - LV.spawnStep * i),
    patience: Math.max(LV.patienceMin, LV.patienceStart - LV.patienceStep * i),
    target: Math.min(LV.targetMax, LV.targetStart + LV.targetStep * i),
    menu: Object.keys(k.items).filter((id) => k.items[id].dish && (k.items[id].from ?? 1) <= n),
  };
}
/** Where each station stands along the back wall. */
const stationXs = (k: KitchenDef) => k.stations.map((_, i, a) => -5.2 + (10.4 * i) / Math.max(1, a.length - 1));

interface Station { cook: string | null; start: number; dur: number }
interface Customer {
  id: number; look: AvatarLookProps; spot: number; x: number; z: number; slot: number;
  state: "in" | "wait" | "out"; order: string[]; patience: number; max: number; mood: "ok" | "happy" | "angry"; value: number;
}
interface Live {
  t: number; len: number; x: number; z: number; yaw: number; moving: boolean; hands: string[]; stations: Record<string, Station>;
  customers: Customer[]; nextId: number; spawnIn: number; coins: number; served: number; lost: number; burnt: number; combo: number; lastServe: number;
  near: { kind: "station"; id: string } | { kind: "customer"; id: number } | null;
  pops: Array<{ id: number; text: string; at: number; x: number; z: number }>; over: boolean; spots: Array<[number, number]>;
}
const lookOf = (i: number): AvatarLookProps => { const r = ROSTER[(i * 7 + 3) % ROSTER.length]; return { gender: r.gender, preset: r.id }; };
const itemOf = (k: KitchenDef, id: string): ItemDef => k.items[id] ?? { name: "Burnt food", icon: "💨", mesh: "burnt" };

function freshLive(k: KitchenDef, seconds: number): Live {
  return {
    t: 0, len: seconds, x: 0, z: -1.2, yaw: Math.PI, moving: false, hands: [],
    stations: Object.fromEntries(k.stations.map((s) => [s.id, { cook: null, start: 0, dur: 0 }])),
    customers: [], nextId: 1, spawnIn: 1.5, coins: 0, served: 0, lost: 0, burnt: 0, combo: 0, lastServe: -99,
    near: null, pops: [], over: false, spots: [],
  };
}

// ---------------------------------------------------------------- the food you see

/** A plain coloured material. */
function M({ c, r = 0.6 }: { c: string; r?: number }) { return <meshStandardMaterial color={c} roughness={r} />; }

function ItemMesh({ k, kind }: { k: KitchenDef; kind: string }) {
  const it = itemOf(k, kind);
  const tray = <mesh position={[0, 0.01, 0]}><boxGeometry args={[0.3, 0.02, 0.22]} /><M c="#e2e8f0" /></mesh>;
  switch (it.mesh) {
    case "chicken": return <group>{tray}{[[-0.06, 0], [0.06, 0.03]].map(([x, z], i) => <group key={i} position={[x, 0.06, z]} rotation={[0, i, 0.4]}><mesh><sphereGeometry args={[0.06, 10, 8]} /><M c="#b45309" r={0.9} /></mesh><mesh position={[0.07, 0, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.012, 0.012, 0.07, 6]} /><M c="#fef3c7" /></mesh></group>)}</group>;
    case "fries": return <group><mesh position={[0, 0.07, 0]}><boxGeometry args={[0.12, 0.14, 0.07]} /><M c={k.colors.stripe} /></mesh>{[-0.04, -0.013, 0.013, 0.04].map((x, i) => <mesh key={i} position={[x, 0.17, (i % 2) * 0.02 - 0.01]}><boxGeometry args={[0.015, 0.08, 0.015]} /><M c="#facc15" /></mesh>)}</group>;
    case "cup": return <group><mesh position={[0, 0.08, 0]}><cylinderGeometry args={[0.065, 0.05, 0.16, 16]} /><M c={k.colors.stripe} /></mesh><mesh position={[0, 0.165, 0]}><cylinderGeometry args={[0.068, 0.068, 0.012, 16]} /><M c="#f8fafc" /></mesh><mesh position={[0.02, 0.22, 0]}><cylinderGeometry args={[0.006, 0.006, 0.12, 6]} /><M c={it.color ?? "#0f172a"} /></mesh></group>;
    case "tub": return <group><mesh position={[0, 0.04, 0]}><cylinderGeometry args={[0.07, 0.06, 0.08, 14]} /><M c="#f8fafc" /></mesh><mesh position={[0, 0.082, 0]}><cylinderGeometry args={[0.066, 0.066, 0.005, 14]} /><M c="#86efac" /></mesh></group>;
    case "bucket": return <group><mesh position={[0, 0.1, 0]}><cylinderGeometry args={[0.12, 0.09, 0.2, 16]} /><M c="#f8fafc" /></mesh><mesh position={[0, 0.1, 0]}><cylinderGeometry args={[0.122, 0.092, 0.08, 16]} /><M c={k.colors.stripe} /></mesh>{[[-0.04, 0], [0.04, 0.02], [0, -0.04]].map(([x, z], i) => <mesh key={i} position={[x, 0.22, z]}><sphereGeometry args={[0.05, 10, 8]} /><M c="#b45309" r={0.9} /></mesh>)}</group>;
    case "wrap": return <group>{tray}<mesh position={[0, 0.06, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.045, 0.045, 0.22, 14]} /><M c="#e7c58f" /></mesh><mesh position={[0.11, 0.06, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.04, 0.04, 0.01, 14]} /><M c="#65a30d" /></mesh></group>;
    case "patty": return <mesh position={[0, 0.03, 0]}><cylinderGeometry args={[0.1, 0.1, 0.04, 16]} /><M c="#78350f" r={0.95} /></mesh>;
    case "burger": case "cheeseburger": return (
      <group>
        <mesh position={[0, 0.03, 0]}><cylinderGeometry args={[0.11, 0.1, 0.05, 16]} /><M c="#d97706" /></mesh>
        <mesh position={[0, 0.07, 0]}><cylinderGeometry args={[0.105, 0.105, 0.035, 16]} /><M c="#78350f" r={0.95} /></mesh>
        {it.mesh === "cheeseburger" && <mesh position={[0, 0.093, 0]}><boxGeometry args={[0.19, 0.01, 0.19]} /><M c="#facc15" /></mesh>}
        <mesh position={[0, 0.1, 0]}><cylinderGeometry args={[0.11, 0.11, 0.012, 16]} /><M c="#4ade80" /></mesh>
        <mesh position={[0, 0.13, 0]} scale={[1, 0.6, 1]}><sphereGeometry args={[0.11, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2]} /><M c="#f59e0b" /></mesh>
      </group>
    );
    case "nuggets": return <group><mesh position={[0, 0.05, 0]}><boxGeometry args={[0.16, 0.1, 0.1]} /><M c={k.colors.stripe} /></mesh>{[[-0.04, 0], [0.01, 0.01], [0.05, -0.01]].map(([x, z], i) => <mesh key={i} position={[x, 0.12, z]}><boxGeometry args={[0.04, 0.03, 0.035]} /><M c="#ca8a04" r={0.9} /></mesh>)}</group>;
    case "sundae": return <group><mesh position={[0, 0.05, 0]}><cylinderGeometry args={[0.07, 0.05, 0.1, 14]} /><M c="#f8fafc" /></mesh><mesh position={[0, 0.13, 0]}><coneGeometry args={[0.065, 0.1, 14]} /><M c="#fef9c3" r={0.3} /></mesh><mesh position={[0, 0.11, 0]}><torusGeometry args={[0.05, 0.012, 6, 14]} /><M c="#7c2d12" /></mesh></group>;
    default: return <mesh position={[0, 0.06, 0]}><dodecahedronGeometry args={[0.08]} /><M c="#1c1917" r={1} /></mesh>;
  }
}

// ---------------------------------------------------------------- the restaurant

function Restaurant({ k, level }: { k: KitchenDef; level: number }) {
  const c = k.colors;
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 1]}><planeGeometry args={[15, 13]} /><meshStandardMaterial color={c.floor} /></mesh>
      {/* Chequered tiles on the customers' side */}
      {Array.from({ length: 30 }, (_, i) => <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[-7 + (i % 10) * 1.5 + ((Math.floor(i / 10) % 2) * 0.75), 0.003, 2.3 + Math.floor(i / 10) * 1.5]}><planeGeometry args={[0.75, 0.75]} /><meshStandardMaterial color="#000000" transparent opacity={0.06} /></mesh>)}
      <mesh position={[0, 2, -5.2]}><boxGeometry args={[15, 4, 0.2]} /><meshStandardMaterial color={c.wall} /></mesh>
      {/* The brand's stripes along the back wall */}
      {[0.35, 1.9].map((y) => <mesh key={y} position={[0, y, -5.08]}><boxGeometry args={[15, 0.5, 0.04]} /><meshStandardMaterial color={c.stripe} /></mesh>)}
      <mesh position={[-7.4, 2, 0.5]}><boxGeometry args={[0.2, 4, 11.5]} /><meshStandardMaterial color={c.wall} /></mesh>
      <mesh position={[7.4, 2, -1.6]}><boxGeometry args={[0.2, 4, 7.2]} /><meshStandardMaterial color={c.wall} /></mesh>
      {[-2.5, 1.5].map((z) => <mesh key={z} position={[-7.28, 2.1, z]}><boxGeometry args={[0.05, 1.6, 2.2]} /><meshStandardMaterial color="#bae6fd" emissive="#7dd3fc" emissiveIntensity={0.35} /></mesh>)}
      {/* The name over the kitchen, and the menu boards either side */}
      <Sign lines={[{ t: k.sign, c: c.accent === c.stripe ? "#ffffff" : c.accent, s: 70 }, { t: `${k.tagline} · Level ${level}`, c: "#ffffff", s: 38 }]} at={[0, 3.6, -5.06]} size={[4.6, 1]} bg={c.stripe} />
      {[-5, 5].map((x) => <mesh key={x} position={[x, 3.45, -5.07]}><boxGeometry args={[3, 0.9, 0.03]} /><meshStandardMaterial color="#111827" emissive="#1f2937" emissiveIntensity={0.4} /></mesh>)}
      {/* The counter */}
      <mesh position={[0, 0.5, COUNTER_Z]}><boxGeometry args={[12, 1, 0.75]} /><meshStandardMaterial color={c.counter} /></mesh>
      <mesh position={[0, 1.02, COUNTER_Z]}><boxGeometry args={[12.2, 0.06, 0.9]} /><meshStandardMaterial color={c.top} roughness={0.3} /></mesh>
      {SPOTS.map((x) => <group key={x} position={[x, 1.06, COUNTER_Z]}><mesh><boxGeometry args={[0.5, 0.02, 0.36]} /><meshStandardMaterial color={c.stripe} /></mesh><mesh position={[0.45, 0.12, -0.1]}><boxGeometry args={[0.28, 0.22, 0.2]} /><meshStandardMaterial color="#1f2937" /></mesh></group>)}
      {/* Tables for the customers */}
      {[[-5.4, 4.6], [-1.8, 4.9], [1.8, 4.9]].map(([x, z], i) => <group key={i} position={[x, 0, z]}><mesh position={[0, 0.72, 0]}><boxGeometry args={[1.2, 0.06, 0.8]} /><meshStandardMaterial color={c.top} /></mesh><mesh position={[0, 0.36, 0]}><cylinderGeometry args={[0.05, 0.08, 0.72, 8]} /><meshStandardMaterial color="#334155" /></mesh>{[-0.75, 0.75].map((dx) => <mesh key={dx} position={[dx, 0.42, 0]}><boxGeometry args={[0.35, 0.08, 0.7]} /><meshStandardMaterial color={c.stripe} /></mesh>)}</group>)}
      <mesh position={[7.35, 1.3, 5.5]}><boxGeometry args={[0.1, 2.6, 1.6]} /><meshStandardMaterial color="#7dd3fc" transparent opacity={0.35} /></mesh>
      {[-4, -1.3, 1.3, 4].map((x) => <mesh key={x} position={[x, 3.85, -1.2]}><boxGeometry args={[1.6, 0.06, 0.4]} /><meshStandardMaterial color={c.light} emissive={c.light} emissiveIntensity={0.9} /></mesh>)}
    </group>
  );
}

function StationMesh({ k, st, x, locked }: { k: KitchenDef; st: StationDef; x: number; locked: boolean }) {
  const steel = locked ? "#64748b" : "#cbd5e1";
  const base = <mesh position={[0, 0.5, 0]}><boxGeometry args={[1.15, 1, 0.9]} /><meshStandardMaterial color={steel} metalness={0.5} roughness={0.35} /></mesh>;
  return (
    <group position={[x, 0, ST_Z]}>
      {st.look === "fridge" ? <group><mesh position={[0, 1, 0]}><boxGeometry args={[1.05, 2, 0.9]} /><meshStandardMaterial color={locked ? "#64748b" : "#f8fafc"} /></mesh><mesh position={[0, 1.2, 0.46]}><boxGeometry args={[0.8, 1.1, 0.02]} /><meshStandardMaterial color="#93c5fd" emissive="#60a5fa" emissiveIntensity={0.25} /></mesh></group>
        : st.look === "bin" ? <mesh position={[0, 0.4, 0.6]}><cylinderGeometry args={[0.32, 0.28, 0.8, 16]} /><meshStandardMaterial color="#475569" /></mesh>
        : st.look === "drinks" || st.look === "icecream" ? <group>{base}<mesh position={[0, 1.55, -0.1]}><boxGeometry args={[1.05, 1.1, 0.6]} /><meshStandardMaterial color={st.look === "drinks" ? k.colors.stripe : "#f8fafc"} /></mesh>{[-0.3, 0, 0.3].map((dx) => <mesh key={dx} position={[dx, 1.15, 0.22]}><cylinderGeometry args={[0.03, 0.03, 0.12, 8]} /><meshStandardMaterial color="#94a3b8" metalness={0.7} /></mesh>)}</group>
        : base}
      {st.look === "fryer" && <group position={[0, 1.02, 0]}><mesh><boxGeometry args={[0.9, 0.04, 0.6]} /><meshStandardMaterial color="#a16207" emissive="#f59e0b" emissiveIntensity={0.35} /></mesh><mesh position={[0, 0.12, -0.25]}><boxGeometry args={[0.6, 0.2, 0.04]} /><meshStandardMaterial color="#1f2937" /></mesh></group>}
      {st.look === "grill" && <mesh position={[0, 1.02, 0]}><boxGeometry args={[1.05, 0.04, 0.8]} /><meshStandardMaterial color="#1c1917" emissive="#7c2d12" emissiveIntensity={0.5} /></mesh>}
      {st.look === "prep" && <mesh position={[0, 1.02, 0]}><boxGeometry args={[1, 0.03, 0.7]} /><meshStandardMaterial color="#fef3c7" /></mesh>}
      {locked && <mesh position={[0, 1.4, 0.5]}><boxGeometry args={[1.1, 0.06, 0.06]} /><meshStandardMaterial color="#ef4444" /></mesh>}
    </group>
  );
}

// ---------------------------------------------------------------- the frame loop

interface Snapshot {
  t: number; len: number; coins: number; served: number; lost: number; burnt: number; combo: number; moving: boolean; hands: string[];
  stations: Record<string, { cook: string | null; progress: number; burn: number }>;
  customers: Array<{ id: number; slot: number; look: AvatarLookProps; x: number; z: number; state: Customer["state"]; order: string[]; frac: number; mood: Customer["mood"] }>;
  pops: Array<{ id: number; text: string; x: number; z: number; age: number }>;
  action: string | null; hint: string; over: boolean;
}

function Scene({ k, level, live, controls, keys, paused, onAction, onBurn, look, snap }: {
  k: KitchenDef; level: number; live: React.RefObject<Live>; controls: React.RefObject<Controls>; keys: React.RefObject<Set<string>>;
  paused: React.RefObject<boolean>; onAction: React.RefObject<() => void>; onBurn: (st: StationDef, x: number) => void; look: AvatarLookProps; snap: Snapshot;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const camX = useRef(0);
  const me = useRef<THREE.Group>(null);
  const groups = useRef<Record<number, THREE.Group | null>>({});
  const spots = useRef<Array<[number, number]>>([]);
  const xs = stationXs(k);
  const L = levelOf(k, level);

  useFrame((_, raw) => {
    const s = live.current, dt = Math.min(raw, 0.05);
    // The camera keeps framing the room even while a sheet is open.
    const aspect = size.width / Math.max(1, size.height), narrow = aspect < 0.85;
    const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aspect;
    const d = Math.min(21, Math.max(10, (narrow ? 5.6 : 7) / halfTan));
    const wantX = narrow ? Math.max(-2.6, Math.min(2.6, s.x * 0.75)) : 0;
    camX.current += (wantX - camX.current) * Math.min(1, dt * 4);
    camera.position.set(camX.current, 0.4 + d * 0.634, -0.6 + d * 0.773);
    camera.lookAt(camX.current, 0.4, -0.6);
    if (!s || s.over || paused.current) return;
    s.t += dt;
    const kk = keys.current;
    const ix = controls.current.x + (kk.has("d") || kk.has("arrowright") ? 1 : 0) - (kk.has("a") || kk.has("arrowleft") ? 1 : 0);
    const iy = controls.current.y + (kk.has("w") || kk.has("arrowup") ? 1 : 0) - (kk.has("s") || kk.has("arrowdown") ? 1 : 0);
    const len = Math.hypot(ix, iy);
    s.moving = len > 0.08;
    if (s.moving) {
      const vx = (ix / len) * SPEED * Math.min(1, len), vz = -(iy / len) * SPEED * Math.min(1, len);
      s.x = Math.min(MAX_X, Math.max(MIN_X, s.x + vx * dt));
      s.z = Math.min(MAX_Z, Math.max(MIN_Z, s.z + vz * dt));
      s.yaw = Math.atan2(vx, vz);
    }
    if (me.current) { me.current.position.set(s.x, 0, s.z); me.current.rotation.y = s.yaw; }

    // Customers: come in, wait (patience runs down), leave.
    const left = s.len - s.t;
    s.spawnIn -= dt;
    const free = SPOTS.map((_, i) => i).filter((i) => !s.customers.some((c) => c.spot === i && c.state !== "out"));
    const slot = Array.from({ length: SLOTS }, (_, i) => i).find((i) => !s.customers.some((c) => c.slot === i));
    if (left > 6 && s.spawnIn <= 0 && free.length && slot !== undefined) {
      const r = rnd();
      const n = level >= LV.threeItemsFrom && r < 0.15 ? 3 : level >= LV.twoItemsFrom && r < 0.5 ? 2 : 1;
      const spot = free[Math.floor(rnd() * free.length)];
      const max = L.patience * (n === 3 ? 1.6 : n === 2 ? 1.3 : 1) * (calmRef.calm ? 1.3 : 1);
      const order = Array.from({ length: n }, () => L.menu[Math.floor(rnd() * L.menu.length)]);
      s.customers.push({ id: s.nextId++, look: lookOf(s.nextId + level * 3), spot, x: DOOR[0], z: DOOR[1], slot, state: "in",
        order, patience: max, max, mood: "ok", value: order.reduce((a, o) => a + (k.items[o].coins ?? 0), 0) });
      s.spawnIn = L.spawn * (0.75 + rnd() * 0.5);
    }
    for (const c of s.customers) {
      const tx = c.state === "out" ? DOOR[0] : SPOTS[c.spot], tz = c.state === "out" ? DOOR[1] : SPOT_Z;
      const dx = tx - c.x, dz = tz - c.z, dd = Math.hypot(dx, dz);
      if (dd > 0.05) { const step = Math.min(dd, 1.9 * dt); c.x += (dx / dd) * step; c.z += (dz / dd) * step; }
      else if (c.state === "in") c.state = "wait";
      if (c.state === "wait") {
        c.patience -= dt;
        if (c.patience <= 0 || left <= 0) {
          c.state = "out"; c.mood = "angry";
          if (left > 0) { s.lost++; s.combo = 0; s.pops.push({ id: s.nextId++, text: "😠 Walked out!", at: s.t, x: c.x, z: c.z }); gameAudio.sfx("error"); }
        }
      }
      const g = groups.current[c.slot];
      if (g) { g.position.set(c.x, 0, c.z); g.rotation.y = c.state === "wait" ? Math.PI : Math.atan2(dx, dz); }
    }
    s.customers = s.customers.filter((c) => !(c.state === "out" && Math.hypot(c.x - DOOR[0], c.z - DOOR[1]) < 0.1));
    s.pops = s.pops.filter((p) => s.t - p.at < 1.6).slice(-POPS);

    // Burning: food left ready too long.
    k.stations.forEach((st, i) => {
      const x = s.stations[st.id];
      if (st.kind === "cook" && st.burns !== false && x.cook && x.cook !== "burnt" && s.t >= x.start + x.dur + KITCHENS.burnAfter) {
        x.cook = "burnt"; s.burnt++; onBurn(st, xs[i]);
      }
    });

    // What you're next to.
    s.near = null;
    if (s.z < ST_FRONT + 0.45) {
      let best = -1, bd = 9;
      xs.forEach((x, i) => { const dd = Math.abs(x - s.x); if (dd < bd) { bd = dd; best = i; } });
      if (best >= 0 && bd < 0.8) s.near = { kind: "station", id: k.stations[best].id };
    } else if (s.z > MAX_Z - 0.5) {
      const c = s.customers.find((c) => c.state === "wait" && Math.abs(SPOTS[c.spot] - s.x) < 1.15);
      if (c) s.near = { kind: "customer", id: c.id };
    }
    if (kk.has(" ") || kk.has("e")) { kk.delete(" "); kk.delete("e"); onAction.current(); }

    // Glowing circles: a customer you can serve, a dish that's ready and wanted.
    const want = s.customers.filter((c) => c.state === "wait").flatMap((c) => c.order);
    const list: Array<[number, number]> = [];
    for (const c of s.customers) if (c.state === "wait" && c.order.some((o) => s.hands.includes(o))) list.push([SPOTS[c.spot], 0.15]);
    k.stations.forEach((st, i) => {
      const x = s.stations[st.id];
      if (x.cook && x.cook !== "burnt" && s.t >= x.start + x.dur && (want.includes(x.cook) || feeds(k, x.cook, want))) list.push([xs[i], ST_FRONT]);
    });
    spots.current = list.slice(0, 6);
    s.spots = spots.current;
    if (s.t >= s.len) s.over = true;
  });

  return (
    <>
      <ambientLight intensity={0.7} />
      <directionalLight position={[4, 9, 6]} intensity={1.1} />
      <pointLight position={[0, 3.2, -1]} intensity={12} distance={12} color="#fff7ed" />
      <Restaurant k={k} level={level} />
      {k.stations.map((st, i) => <StationMesh key={st.id} k={k} st={st} x={xs[i]} locked={st.from > level} />)}
      {k.stations.map((st, i) => {
        const x = snap.stations[st.id];
        const high = st.look === "drinks" || st.look === "icecream" || st.look === "fridge";
        return (
          <group key={`s-${st.id}`} position={[xs[i], 1.04, ST_Z + 0.25]}>
            {x?.cook && <ItemMesh k={k} kind={x.cook} />}
            <Html position={[0, high ? 1.35 : 0.75, 0]} center distanceFactor={13} zIndexRange={[20, 0]}>
              <div className="pointer-events-none flex flex-col items-center gap-0.5">
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-black whitespace-nowrap ${st.from > level ? "bg-slate-700 text-slate-300" : "bg-slate-950/80 text-white"}`}>{st.icon} {st.from > level ? `Level ${st.from}` : st.label}</span>
                {x?.cook && x.progress < 1 && <span className="w-14 h-1.5 rounded-full bg-black/40 overflow-hidden"><span className="block h-full bg-amber-400" style={{ width: `${x.progress * 100}%` }} /></span>}
                {x?.cook && x.progress >= 1 && x.cook !== "burnt" && <span className={`rounded-full px-1.5 text-[10px] font-black ${x.burn > 0.5 ? "bg-rose-500 text-white animate-pulse" : "bg-emerald-400 text-emerald-950"}`}>{x.burn > 0.5 ? "Burning!" : "Ready"}</span>}
                {x?.cook === "burnt" && <span className="rounded-full px-1.5 text-[10px] font-black bg-stone-900 text-white">Burnt: tap to clear</span>}
              </div>
            </Html>
          </group>
        );
      })}
      <ActionSpots spots={spots} />
      <group ref={me}>
        <Suspense fallback={null}><CitizenAvatar look={look} animation={snap.moving ? "walk" : "idle"} pace={snap.moving ? SPEED : undefined} /></Suspense>
        {snap.hands.map((h, i) => <group key={i} position={[(i - (snap.hands.length - 1) / 2) * 0.28, 1.15 + i * 0.02, 0.38]}><ItemMesh k={k} kind={h} /></group>)}
      </group>
      {Array.from({ length: SLOTS }, (_, slot) => {
        const c = snap.customers.find((x) => x.slot === slot);
        return (
          <group key={slot} ref={(g) => { groups.current[slot] = g; }} visible={!!c} position={c ? [c.x, 0, c.z] : [DOOR[0], 0, DOOR[1]]}>
            {c && <Suspense fallback={null}><CitizenAvatar key={c.id} look={c.look} animation={c.state === "wait" ? "idle" : "walk"} pace={c.state === "wait" ? undefined : 1.9} /></Suspense>}
            <Html position={[0, 2.35, 0]} center distanceFactor={13} zIndexRange={[30, 10]}>
              <div className="pointer-events-none flex flex-col items-center gap-1">
                {c && c.state !== "out" && (
                  <>
                    <span className="rounded-2xl bg-white shadow-lg px-2 py-1 flex gap-1 text-2xl leading-none">{c.order.map((o, i) => <span key={i}>{itemOf(k, o).icon}</span>)}</span>
                    <span className="w-16 h-1.5 rounded-full bg-black/30 overflow-hidden"><span className={`block h-full ${c.frac > 0.5 ? "bg-emerald-400" : c.frac > 0.25 ? "bg-amber-400" : "bg-rose-500"}`} style={{ width: `${c.frac * 100}%` }} /></span>
                  </>
                )}
                {c && c.state === "out" && <span className="text-3xl">{c.mood === "happy" ? "😋" : "😠"}</span>}
              </div>
            </Html>
          </group>
        );
      })}
      {Array.from({ length: POPS }, (_, i) => {
        const p = snap.pops[i];
        return (
          <Html key={i} position={p ? [p.x, 2.9 + p.age * 0.6, p.z] : [0, -5, 0]} center zIndexRange={[40, 30]}>
            <span className="pointer-events-none text-sm font-black text-amber-300 whitespace-nowrap drop-shadow" style={{ opacity: p ? 1 - p.age / 1.6 : 0 }}>{p?.text ?? ""}</span>
          </Html>
        );
      })}
    </>
  );
}
/** The Calm crowd booster, read by the frame loop (set once per level). */
const calmRef = { calm: false };

/** Does this item go into something a customer wants (a patty into a burger…)? */
function feeds(k: KitchenDef, item: string, want: string[]): boolean {
  return k.stations.some((st) => st.kind === "add" && st.adds?.some((a) => a.from === item && (want.includes(a.to) || feeds(k, a.to, want))));
}

// ---------------------------------------------------------------- what to do next

function actionLabel(k: KitchenDef, s: Live, level: number, cap: number): string | null {
  const n = s.near;
  if (!n) return null;
  if (n.kind === "customer") {
    const c = s.customers.find((x) => x.id === n.id);
    return c && c.order.some((o) => s.hands.includes(o)) ? "🤲 Serve" : null;
  }
  const st = k.stations.find((x) => x.id === n.id)!, x = s.stations[n.id], full = s.hands.length >= cap;
  if (st.from > level) return null;
  if (st.kind === "bin") return s.hands.length ? `🗑️ Bin the ${itemOf(k, s.hands[s.hands.length - 1]).name.toLowerCase()}` : null;
  if (st.kind === "source") return full ? null : `${st.icon} Take ${itemOf(k, st.makes!).name.toLowerCase()}`;
  if (st.kind === "add") { const a = st.adds!.find((a) => s.hands.includes(a.from)); return a ? `${st.icon} Make a ${itemOf(k, a.to).name.toLowerCase()}` : null; }
  if (x.cook === "burnt") return "🗑️ Clear the burnt food";
  if (x.cook && s.t >= x.start + x.dur) return full ? null : `🤲 Take the ${itemOf(k, x.cook).name.toLowerCase()}`;
  if (x.cook) return null;
  return `${st.icon} Cook ${itemOf(k, st.makes!).name.toLowerCase()}`;
}

/** How to make something: where it's cooked, or what it's put together from. */
function howTo(k: KitchenDef, item: string, hands: string[], depth = 0): string {
  if (depth > 3) return "";
  const cooker = k.stations.find((st) => (st.kind === "cook" || st.kind === "source") && st.makes === item);
  if (cooker) return `${itemOf(k, item).name}: ${cooker.kind === "source" ? "take it from" : "cook it at"} the ${cooker.label.toLowerCase()}.`;
  for (const st of k.stations) {
    const a = st.adds?.find((a) => a.to === item);
    if (!a) continue;
    if (hands.includes(a.from)) return `Take your ${itemOf(k, a.from).name.toLowerCase()} to the ${st.label.toLowerCase()} station.`;
    return `${itemOf(k, item).name}: ${itemOf(k, a.from).name.toLowerCase()}, then the ${st.label.toLowerCase()} station. ` + howTo(k, a.from, hands, depth + 1).split(": ").slice(1).join(": ");
  }
  return "";
}

function hintFor(k: KitchenDef, s: Live): string {
  if (s.t < 4 && !s.customers.length) return "Customers are coming in. Get ready!";
  const want = s.customers.filter((c) => c.state === "wait").flatMap((c) => c.order);
  if (!want.length) return "Waiting for customers…";
  if (want.some((o) => s.hands.includes(o))) return "Take it to the customer who ordered it.";
  return howTo(k, want[0], s.hands);
}

function snapshot(k: KitchenDef, s: Live, level: number, cap: number): Snapshot {
  const stations = Object.fromEntries(k.stations.map((st) => {
    const x = s.stations[st.id];
    const progress = x.cook ? Math.min(1, (s.t - x.start) / Math.max(0.01, x.dur)) : 0;
    const burn = x.cook && x.cook !== "burnt" && st.burns !== false && progress >= 1 ? Math.min(1, (s.t - x.start - x.dur) / KITCHENS.burnAfter) : 0;
    return [st.id, { cook: x.cook, progress, burn }];
  }));
  return {
    t: s.t, len: s.len, coins: s.coins, served: s.served, lost: s.lost, burnt: s.burnt, combo: s.combo, moving: s.moving, hands: [...s.hands], stations,
    customers: s.customers.map((c) => ({ id: c.id, slot: c.slot, look: c.look, x: c.x, z: c.z, state: c.state, order: [...c.order], frac: Math.max(0, c.patience / c.max), mood: c.mood })),
    pops: s.pops.map((p) => ({ id: p.id, text: p.text, x: p.x, z: p.z, age: s.t - p.at })),
    action: actionLabel(k, s, level, cap), hint: hintFor(k, s), over: s.over,
  };
}

const starsOf = (coins: number, target: number) => (coins >= 2 * target ? 3 : coins * 2 >= 3 * target ? 2 : coins >= target ? 1 : 0);

// ---------------------------------------------------------------- one level

function KitchenPlay({ kid, run, continues, paused, stuck, won, quit }: PlayProps & { kid: KitchenId }) {
  const k = KITCHEN[kid];
  const { citizen } = useCitizen();
  const money = useMoney();
  const L = levelOf(k, run.level);
  const cap = run.boosters.includes("tray") ? 3 : 2;
  const quality = useState(() => canvasQuality())[0];
  const [live] = useState(() => ({ current: freshLive(k, L.seconds) }) as React.RefObject<Live>);
  const controls = useRef<Controls>({ x: 0, y: 0 });
  const keys = useRef<Set<string>>(new Set());
  const pausedRef = useRef(paused);
  const [snap, setSnap] = useState<Snapshot>(() => snapshot(k, live.current, run.level, cap));
  const reported = useRef(false);
  useEffect(() => { pausedRef.current = paused; }, [paused]);
  useEffect(() => { calmRef.calm = run.boosters.includes("calm"); }, [run.boosters]);
  // Development only: the dev page's tests read and steer the game.
  useEffect(() => { if (process.env.NODE_ENV !== "production") (window as unknown as { __KITCHEN: unknown }).__KITCHEN = { live, act }; });

  // Overtime bought after the clock ran out: more time on this shift.
  useEffect(() => {
    if (!continues) return;
    const s = live.current; s.len = Math.max(s.len, s.t) + SH.continueSeconds; s.over = false; s.spawnIn = 0.5;
    reported.current = false;
  }, [continues, live]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current.add(e.key.toLowerCase());
    const up = (e: KeyboardEvent) => { const kk = e.key.toLowerCase(); if (kk !== " " && kk !== "e") keys.current.delete(kk); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  // The HUD reads the game ~8 times a second, and reports the end of the shift.
  useEffect(() => {
    const t = setInterval(() => {
      const s = live.current;
      setSnap(snapshot(k, s, run.level, cap));
      if (s.over && !reported.current && !pausedRef.current) {
        reported.current = true;
        const stars = starsOf(s.coins, L.target), mistakes = s.lost + s.burnt;
        if (stars > 0) { gameAudio.sfx("win"); won(stars, mistakes); } else { gameAudio.sfx("lose"); stuck(mistakes); }
      }
    }, 120);
    return () => clearInterval(t);
  }, [k, live, run.level, cap, L.target, won, stuck]);

  const act = useRef<() => void>(() => {});
  useEffect(() => { act.current = doAction; });
  const doAction = () => {
    const s = live.current, n = s.near;
    if (!n || s.over || pausedRef.current) return;
    if (n.kind === "customer") {
      const c = s.customers.find((x) => x.id === n.id);
      if (!c) return;
      let gave = false;
      for (let i = c.order.length - 1; i >= 0; i--) {
        const h = s.hands.indexOf(c.order[i]);
        if (h >= 0) { s.hands.splice(h, 1); c.order.splice(i, 1); gave = true; }
      }
      if (!gave) return;
      gameAudio.playClickSound();
      if (!c.order.length) {
        const frac = Math.max(0, c.patience / c.max);
        s.combo = s.t - s.lastServe <= KITCHENS.comboSeconds ? s.combo + 1 : 1;
        s.lastServe = s.t;
        const tip = Math.round(c.value * (KITCHENS.tipPct / 100) * frac);
        const combo = (s.combo - 1) * KITCHENS.comboBonus;
        const got = c.value + tip + combo;
        s.coins += got; s.served++;
        c.state = "out"; c.mood = "happy";
        s.pops.push({ id: s.nextId++, text: `+${got}${tip ? ` (tip ${tip})` : ""}${s.combo > 1 ? ` · combo ×${s.combo}` : ""}`, at: s.t, x: c.x, z: c.z });
        gameAudio.playCoinSound();
      }
      return;
    }
    const st = k.stations.find((x) => x.id === n.id)!, x = s.stations[n.id];
    if (st.from > run.level) return;
    if (st.kind === "bin") { if (s.hands.length) { s.hands.pop(); gameAudio.playClickSound(); } return; }
    if (st.kind === "source") { if (s.hands.length < cap) { s.hands.push(st.makes!); gameAudio.playClickSound(); } return; }
    if (st.kind === "add") {
      const a = st.adds!.find((a) => s.hands.includes(a.from));
      if (a) { s.hands[s.hands.indexOf(a.from)] = a.to; gameAudio.playClickSound(); }
      return;
    }
    if (x.cook === "burnt") { x.cook = null; gameAudio.playClickSound(); return; }
    if (x.cook && s.t >= x.start + x.dur) { if (s.hands.length < cap) { s.hands.push(x.cook); x.cook = null; gameAudio.playClickSound(); } return; }
    if (x.cook) return;
    x.cook = st.makes!; x.start = s.t; x.dur = st.secs ?? 3;
    gameAudio.playClickSound();
  };
  const onBurn = (_st: StationDef, x: number) => {
    const s = live.current;
    s.pops.push({ id: s.nextId++, text: "💨 Burnt!", at: s.t, x, z: ST_FRONT });
    gameAudio.sfx("error");
  };

  const left = Math.max(0, Math.ceil(snap.len - snap.t));
  const pct = Math.min(1, snap.coins / (2 * L.target));
  const mistakes = snap.lost + snap.burnt, insured = run.boosters.includes("insurance");
  const stars = starsOf(snap.coins, L.target);

  return (
    <div className="fixed inset-0 z-[70] select-none touch-none text-white" style={{ background: k.colors.bg }}>
      <Canvas frameloop="demand" dpr={quality.dpr} camera={{ position: [0, 8.6, 9.4], fov: 55, near: 0.1, far: 80 }} gl={{ powerPreference: quality.powerPreference }}>
        <AdaptiveFrames idle={60} />
        <color attach="background" args={[k.colors.bg]} />
        <Scene k={k} level={run.level} live={live} controls={controls} keys={keys} paused={pausedRef} onAction={act} onBurn={onBurn} look={citizen?.look ?? { gender: "woman" }} snap={snap} />
      </Canvas>
      <div className="absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 flex items-start gap-2 pointer-events-none">
        <div className="rounded-2xl bg-black/70 px-3 py-2 flex-1 max-w-md">
          <div className="flex items-center justify-between text-xs font-black"><span>{k.icon} {k.name} · Level {run.level}</span><span className="tabular-nums">⏱ {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span></div>
          <div className="mt-1 relative h-3 rounded-full bg-white/15 overflow-hidden">
            <div className="h-full bg-gradient-to-r from-amber-400 to-orange-500" style={{ width: `${pct * 100}%` }} />
            {[0.5, 0.75, 1].map((m) => <span key={m} className="absolute top-0 h-full w-0.5 bg-white/60" style={{ left: `${m * 100 - 0.5}%` }} />)}
          </div>
          <div className="mt-1 flex justify-between text-[11px] font-black"><span>🪙 {snap.coins} · {snap.served} served</span><span>{"⭐".repeat(stars) || `Target ${L.target}`}</span></div>
          {run.paid && (
            <div className="mt-0.5 flex justify-between text-[11px] font-black">
              <span className={mistakes && !insured ? "text-rose-300" : "text-white/60"}>{mistakes ? `${snap.lost} walked out · ${snap.burnt} burnt${insured ? " (insured)" : ` · −${money(mistakes * run.mistake)}`}` : "No mistakes 👌"}</span>
              <span className="text-emerald-300">Target: +{money(run.reward)}</span>
            </div>
          )}
        </div>
        <button onClick={() => quit(mistakes)} className="pointer-events-auto rounded-full bg-black/60 px-3 py-2 text-xs font-black">Give up</button>
      </div>
      {snap.hint && <p className="absolute z-[80] top-[calc(max(0.6rem,env(safe-area-inset-top))+5.4rem)] inset-x-3 text-center pointer-events-none"><span className="inline-block rounded-full bg-black/60 px-3 py-1 text-xs font-bold">{snap.hint}</span></p>}
      {snap.combo > 1 && <p className="absolute z-[80] top-1/3 inset-x-0 text-center text-3xl font-black text-amber-300 drop-shadow pointer-events-none animate-bounce">Combo ×{snap.combo}!</p>}
      <div className="absolute z-[80] left-3 bottom-[max(1rem,env(safe-area-inset-bottom))]"><MoveStick controls={controls} allowRun={false} label={false} /></div>
      <div className="absolute z-[80] right-4 bottom-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col items-end gap-2">
        <p className="text-[10px] font-black uppercase tracking-widest text-white/60 -mb-1">In your hands</p>
        <div className="flex gap-1">{Array.from({ length: cap }, (_, i) => <span key={i} className="w-11 h-11 rounded-2xl bg-black/60 border border-white/20 flex items-center justify-center text-2xl">{snap.hands[i] ? itemOf(k, snap.hands[i]).icon : ""}</span>)}</div>
        <button onPointerDown={(e) => { e.preventDefault(); act.current(); }} disabled={!snap.action}
          className="min-w-[9rem] h-20 px-5 rounded-3xl text-base font-black shadow-2xl transition-transform active:scale-95 disabled:bg-white/15 disabled:text-white/40"
          style={snap.action ? { background: k.colors.accent, color: k.colors.accent === k.colors.stripe ? "#fff" : "#1c1917" } : undefined}>
          {snap.action ?? "Walk to a station or a customer"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the game: levels around the kitchen

const TONES: Record<KitchenId, Tone> = {
  kfc: { panel: "from-red-900 to-stone-950", accent: "bg-red-500", accentText: "text-white", node: "bg-red-600 text-white" },
  mcd: { panel: "from-red-800 to-stone-950", accent: "bg-yellow-400", accentText: "text-yellow-950", node: "bg-yellow-500 text-yellow-950" },
};
function KfcPlay(p: PlayProps) { return <KitchenPlay kid="kfc" {...p} />; }
function McdPlay(p: PlayProps) { return <KitchenPlay kid="mcd" {...p} />; }
const PLAY: Record<KitchenId, React.ComponentType<PlayProps>> = { kfc: KfcPlay, mcd: McdPlay };

export function KitchenRush({ kitchen, onClose, demo }: { kitchen: KitchenId; onClose: () => void; demo?: { level: number } }) {
  const k = KITCHEN[kitchen];
  return (
    <LevelShell game={k.game as PuzzleGame} title={`${k.name} Kitchen`} icon={k.icon} tone={TONES[kitchen]} areas={k.areas} areaEvery={10} demo={demo} onClose={onClose} Play={PLAY[kitchen]}
      describe={(n) => { const L = levelOf(k, n); const fresh = L.menu.filter((d) => k.items[d].from === n); return `${Math.round(L.seconds)} s shift · target ${L.target} coins · ${L.menu.length} dishes${fresh.length ? ` · NEW: ${fresh.map((d) => k.items[d].name).join(", ")}` : ""}`; }}
      rules={[
        "🕹️ Walk with the stick (or WASD). The big button does whatever's in front of you: cook, take, put together, serve.",
        "👀 Each customer shows their order and a patience bar. Serve them before it runs out, or they walk out.",
        `🔥 Take food off as soon as it's ready: left ${KITCHENS.burnAfter} seconds, it burns. Burnt food and walk-outs are mistakes and cost AED.`,
        "💸 Quick service earns tips; serve customers back to back for a combo.",
        "⭐ Make the coin target for ⭐, 1.5× for ⭐⭐, 2× for ⭐⭐⭐.",
      ]} />
  );
}
