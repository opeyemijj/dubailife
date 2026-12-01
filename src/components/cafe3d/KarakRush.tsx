"use client";
/* eslint-disable react-hooks/immutability -- the frame loop moves the game's live state, as in every scene here */

// Karak Rush: the 3D café game (a time-management cooking game, Dubai Life's own). You run Uncle Omar's counter.
// Customers walk in from the street and wait at the counter with their order and a patience bar. Make it at the stations
// behind you and carry it over:
//   kettle → karak · saffron jar (with a karak in hand) → saffron karak · sweet stand → luqaimat ·
//   oven → manakish, or kunafa if you bring it cheese from the fridge · bin: throw away what you're holding.
// Food left too long burns. Quick service earns tips and combos; a shift is 2½ minutes, with 1–3 stars against the day's
// target. Each day adds a dish and more customers; story characters drop in as VIPs. Coins are paid out as game AED by the
// server (karak_end), which also counts every order for café tournaments, races and events. Upgrades are bought with AED.
//
// Like every scene here, it moves three.js objects frame by frame, outside React's render; the HUD reads a snapshot.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { CitizenAvatar } from "@/components/avatar/CitizenAvatar";
import { ROSTER, type AvatarLookProps } from "@/components/avatar/roster";
import { MoveStick, type Controls } from "@/components/street/StreetWorld";
import { ActionSpots, Sign } from "@/components/fly/AirportWalk";
import { useCitizen } from "@/lib/citizenStore";
import { canvasQuality } from "@/lib/device";
import { supabase } from "@/lib/supabase/client";
import { useMoney } from "@/lib/money";
import { emitGems } from "@/lib/gems";
import { STORY } from "@/lib/playloops";
import ENG from "@/data/engagement/engagement.json";
import { continuePrice, errorText, lgDemo, lgDemoBoosters, lgDemoChest, lgDemoLoseLife, lgRefill } from "@/lib/levelGames";
import { BoosterPicker, ContinueOffer, LivesPill, MoneyLines, OutOfLives, type Tone } from "@/components/levelgames/LevelUI";
import { gameAudio } from "@/utils/gameAudio";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";

const CFG = ENG.karakRush;
type Dish = keyof typeof CFG.menu;
type Item = Dish | "cheese" | "burnt";
type StationId = "kettle" | "saffron" | "oven" | "fridge" | "sweets" | "bin";
const DISHES = Object.keys(CFG.menu) as Dish[];
const CAST = STORY.cast as Record<string, { name: string; icon: string }>;
const VIPS = ["noor", "karim", "lina", "omar", "zara"];

// Used only inside the frame loop and handlers.
const rnd = () => Math.random();

const STATIONS: Array<{ id: StationId; x: number; label: string; icon: string; from: number }> = [
  { id: "kettle", x: -4.4, label: "Kettle", icon: "🫖", from: 1 },
  { id: "saffron", x: -2.6, label: "Saffron", icon: "🧡", from: 3 },
  { id: "oven", x: -0.4, label: "Oven", icon: "🔥", from: 2 },
  { id: "fridge", x: 1.7, label: "Cheese", icon: "🧀", from: 4 },
  { id: "sweets", x: 3.6, label: "Sweets", icon: "🍩", from: 1 },
  { id: "bin", x: 5.3, label: "Bin", icon: "🗑️", from: 1 },
];
const ST_Z = -4.0, ST_FRONT = -3.05, COUNTER_Z = 1.0, SPOTS = [-3.3, 0, 3.3], SPOT_Z = 2.15, DOOR: [number, number] = [6.8, 5.5];
const SLOTS = 6, POPS = 4;
const MIN_X = -5.6, MAX_X = 5.6, MIN_Z = -3.2, MAX_Z = 0.25, SPEED = 3.6;

interface Station { cook: Item | null; start: number; dur: number }
interface Customer {
  id: number; look: AvatarLookProps; spot: number; x: number; z: number;
  state: "in" | "wait" | "out"; order: Dish[]; patience: number; max: number; vip: string | null; mood: "ok" | "happy" | "angry";
  /** Which of the customer slots in the scene shows them. */
  slot: number;
  /** What the order is worth in coins (before the tip). */
  value: number;
}
interface Live {
  t: number; x: number; z: number; yaw: number; moving: boolean;
  hands: Item[]; stations: Record<StationId, Station>;
  customers: Customer[]; nextId: number; spawnIn: number; vipIn: number;
  coins: number; served: number; lost: number; combo: number; lastServe: number;
  /** Coins lost to burnt or binned food, and fines for customers who walked out (paid shifts are charged these). */
  waste: number; fines: number;
  /** How long the shift is (overtime adds to it), and the Calm crowd booster. */
  len: number; calm: boolean;
  near: { kind: "station"; id: StationId } | { kind: "customer"; id: number } | null;
  pops: Array<{ id: number; text: string; at: number; x: number; z: number }>;
  over: boolean; spots: Array<[number, number]>;
}

const lookOf = (i: number): AvatarLookProps => { const r = ROSTER[(i * 7 + 3) % ROSTER.length]; return { gender: r.gender, preset: r.id }; };
const lvl = (up: Record<string, number>, id: string) => Number(up?.[id] ?? 0);
const cookTime = (id: StationId, up: Record<string, number>) => (CFG.stations[id as keyof typeof CFG.stations] as number ?? 1) * Math.pow(0.85, lvl(up, "stoves"));
const unlocked = (day: number) => DISHES.filter((d) => CFG.menu[d].from <= day);
const D = CFG.days;
const spawnEvery = (day: number) => Math.max(D.spawnMin, D.spawnStart - D.spawnStep * (day - 1));
const patienceFor = (day: number, up: Record<string, number>) => Math.max(D.patienceMin, D.patienceStart - D.patienceStep * (day - 1)) * (1 + 0.15 * lvl(up, "patience"));
const capacity = (up: Record<string, number>) => 2 + (lvl(up, "tray") > 0 ? 1 : 0);
const ICON: Record<Item, string> = { ...Object.fromEntries(DISHES.map((d) => [d, CFG.menu[d].icon])), cheese: "🧀", burnt: "💨" } as Record<Item, string>;
const NAME: Record<Item, string> = { ...Object.fromEntries(DISHES.map((d) => [d, CFG.menu[d].name])), cheese: "Cheese", burnt: "Burnt food" } as Record<Item, string>;

function freshLive(day: number, boosters: string[] = [], extra = 0): Live {
  const st = (): Station => ({ cook: null, start: 0, dur: 0 });
  const s: Live = {
    t: 0, x: 0, z: -1.2, yaw: Math.PI, moving: false, hands: [],
    stations: { kettle: st(), saffron: st(), oven: st(), fridge: st(), sweets: st(), bin: st() },
    customers: [], nextId: 1, spawnIn: 1.5, vipIn: 35 + day * 2, coins: 0, served: 0, lost: 0, combo: 0, lastServe: -99,
    near: null, pops: [], over: false, spots: [], waste: 0, fines: 0, len: CFG.shiftSeconds + extra, calm: boosters.includes("calm"),
  };
  // Pre-brewed: a karak ready on the kettle and luqaimat on the stand.
  if (boosters.includes("prebrew")) { s.stations.kettle = { cook: "karak", start: -1, dur: 0.5 }; s.stations.sweets = { cook: "luqaimat", start: -1, dur: 0.5 }; }
  return s;
}
/** What wasting a dish costs (in coins). */
const wasteOf = (it: Item) => (it in CFG.menu ? Math.round(CFG.menu[it as Dish].coins * CFG.money.wastePct / 100) : 0);

// ---------------------------------------------------------------- the food you see

function ItemMesh({ kind }: { kind: Item }) {
  const cup = (top: string) => (
    <group>
      <mesh position={[0, 0.07, 0]}><cylinderGeometry args={[0.08, 0.065, 0.14, 18]} /><meshStandardMaterial color="#f8fafc" /></mesh>
      <mesh position={[0, 0.141, 0]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[0.072, 18]} /><meshStandardMaterial color={top} /></mesh>
    </group>
  );
  const plate = <mesh position={[0, 0.01, 0]}><cylinderGeometry args={[0.15, 0.13, 0.02, 20]} /><meshStandardMaterial color="#e2e8f0" /></mesh>;
  if (kind === "karak") return cup("#a16207");
  if (kind === "saffron") return cup("#f97316");
  if (kind === "luqaimat") return <group>{plate}{[[-0.05, 0], [0.05, 0.02], [0, -0.05]].map(([x, z], i) => <mesh key={i} position={[x, 0.06, z]}><sphereGeometry args={[0.045, 12, 10]} /><meshStandardMaterial color="#d97706" roughness={0.5} /></mesh>)}</group>;
  if (kind === "manakish") return <group>{plate}<mesh position={[0, 0.035, 0]}><cylinderGeometry args={[0.12, 0.12, 0.025, 20]} /><meshStandardMaterial color="#d6b77a" /></mesh><mesh position={[0, 0.05, 0]}><cylinderGeometry args={[0.1, 0.1, 0.006, 20]} /><meshStandardMaterial color="#65a30d" /></mesh></group>;
  if (kind === "kunafa") return <group>{plate}<mesh position={[0, 0.05, 0]}><boxGeometry args={[0.2, 0.06, 0.14]} /><meshStandardMaterial color="#ea580c" /></mesh><mesh position={[0, 0.085, 0]}><boxGeometry args={[0.18, 0.01, 0.12]} /><meshStandardMaterial color="#84cc16" /></mesh></group>;
  if (kind === "cheese") return <mesh position={[0, 0.05, 0]}><boxGeometry args={[0.16, 0.08, 0.12]} /><meshStandardMaterial color="#fef9c3" /></mesh>;
  return <mesh position={[0, 0.06, 0]}><dodecahedronGeometry args={[0.08]} /><meshStandardMaterial color="#1c1917" roughness={1} /></mesh>;
}

// ---------------------------------------------------------------- the café

const RENO_FLOOR = ["#e7d3b0", "#f1f5f9", "#c2410c"], RENO_COUNTER = ["#8b5a2b", "#b8860b", "#0f766e"], RENO_LIGHT = ["#fbbf24", "#f472b6", "#fde68a"];

function Cafe({ reno, day }: { reno: Record<string, number>; day: number }) {
  const floor = RENO_FLOOR[reno.floor ?? 0], counter = RENO_COUNTER[reno.counter ?? 0], light = RENO_LIGHT[reno.lights ?? 0];
  return (
    <group>
      {/* Floor and walls */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 1]} receiveShadow><planeGeometry args={[15, 13]} /><meshStandardMaterial color={floor} /></mesh>
      {Array.from({ length: 7 }, (_, i) => <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[-6 + i * 2, 0.002, 1]}><planeGeometry args={[0.04, 13]} /><meshStandardMaterial color="#000000" transparent opacity={0.06} /></mesh>)}
      <mesh position={[0, 2, -5.2]}><boxGeometry args={[15, 4, 0.2]} /><meshStandardMaterial color="#f5e9d6" /></mesh>
      <mesh position={[0, 0.9, -5.08]}><boxGeometry args={[15, 1.8, 0.04]} /><meshStandardMaterial color="#14b8a6" /></mesh>
      <mesh position={[-7.4, 2, 0.5]}><boxGeometry args={[0.2, 4, 11.5]} /><meshStandardMaterial color="#efe2cc" /></mesh>
      <mesh position={[7.4, 2, -1.6]}><boxGeometry args={[0.2, 4, 7.2]} /><meshStandardMaterial color="#efe2cc" /></mesh>
      {/* Windows on the left wall, street light coming in */}
      {[-2.5, 1.5].map((z) => <mesh key={z} position={[-7.28, 2.1, z]}><boxGeometry args={[0.05, 1.6, 2.2]} /><meshStandardMaterial color="#bae6fd" emissive="#7dd3fc" emissiveIntensity={0.35} /></mesh>)}
      {/* Shelves of cups and jars behind the stations */}
      {[2.6, 3.3].map((y) => <mesh key={y} position={[0, y, -5.0]}><boxGeometry args={[11, 0.06, 0.35]} /><meshStandardMaterial color="#8b5a2b" /></mesh>)}
      {Array.from({ length: 14 }, (_, i) => <mesh key={i} position={[-5 + i * 0.77, 2.72 + (i % 2) * 0.7, -4.95]}><cylinderGeometry args={[0.1, 0.08, 0.2, 12]} /><meshStandardMaterial color={["#f8fafc", "#fde68a", "#99f6e4", "#fecaca"][i % 4]} /></mesh>)}
      {/* The menu board and the café's name */}
      <Sign lines={[{ t: "UNCLE OMAR'S KARAK", c: "#fde68a", s: 64 }, { t: `Day ${day}`, c: "#99f6e4", s: 44 }]} at={[0, 3.75, -5.06]} size={[5, 0.9]} bg="#3b2a1a" />
      {/* The counter between you and the customers */}
      <mesh position={[0, 0.5, COUNTER_Z]} castShadow><boxGeometry args={[12, 1, 0.75]} /><meshStandardMaterial color={counter} /></mesh>
      <mesh position={[0, 1.02, COUNTER_Z]}><boxGeometry args={[12.2, 0.06, 0.9]} /><meshStandardMaterial color="#f8fafc" roughness={0.3} /></mesh>
      {SPOTS.map((x) => <mesh key={x} position={[x, 0.55, COUNTER_Z + 0.39]}><boxGeometry args={[1.6, 0.9, 0.02]} /><meshStandardMaterial color="#facc15" emissive="#facc15" emissiveIntensity={0.15} /></mesh>)}
      {/* Customers' side: stools, plants, the door */}
      {SPOTS.map((x) => <group key={x} position={[x + 0.9, 0, 3.4]}><mesh position={[0, 0.35, 0]}><cylinderGeometry args={[0.22, 0.22, 0.08, 16]} /><meshStandardMaterial color="#7c2d12" /></mesh><mesh position={[0, 0.17, 0]}><cylinderGeometry args={[0.04, 0.06, 0.34, 8]} /><meshStandardMaterial color="#334155" /></mesh></group>)}
      {[[-6.6, 5.6], [-6.6, -0.5], [6.6, 1.8]].map(([x, z], i) => <group key={i} position={[x, 0, z]}><mesh position={[0, 0.25, 0]}><cylinderGeometry args={[0.28, 0.22, 0.5, 12]} /><meshStandardMaterial color="#b45309" /></mesh><mesh position={[0, 0.9, 0]}><sphereGeometry args={[0.45, 14, 12]} /><meshStandardMaterial color="#15803d" /></mesh></group>)}
      <mesh position={[7.35, 1.3, 5.5]}><boxGeometry args={[0.1, 2.6, 1.6]} /><meshStandardMaterial color="#7dd3fc" transparent opacity={0.35} /></mesh>
      {/* Hanging lanterns */}
      {[-4, -1.3, 1.3, 4].map((x) => <group key={x} position={[x, 3.5, -1.2]}><mesh position={[0, 0.5, 0]}><cylinderGeometry args={[0.01, 0.01, 1, 4]} /><meshStandardMaterial color="#1f2937" /></mesh><mesh><sphereGeometry args={[0.2, 14, 12]} /><meshStandardMaterial color={light} emissive={light} emissiveIntensity={0.9} /></mesh></group>)}
    </group>
  );
}

function StationMesh({ id, x, locked }: { id: StationId; x: number; locked: boolean }) {
  const base = <mesh position={[0, 0.5, 0]}><boxGeometry args={[1.4, 1, 0.9]} /><meshStandardMaterial color={locked ? "#64748b" : "#e2e8f0"} /></mesh>;
  return (
    <group position={[x, 0, ST_Z]}>
      {id === "fridge" ? (
        <group><mesh position={[0, 1, 0]}><boxGeometry args={[1.2, 2, 0.9]} /><meshStandardMaterial color={locked ? "#64748b" : "#f8fafc"} /></mesh><mesh position={[0, 1.2, 0.46]}><boxGeometry args={[0.9, 1.1, 0.02]} /><meshStandardMaterial color="#93c5fd" emissive="#60a5fa" emissiveIntensity={0.25} /></mesh></group>
      ) : id === "bin" ? (
        <mesh position={[0, 0.4, 0.6]}><cylinderGeometry args={[0.35, 0.3, 0.8, 16]} /><meshStandardMaterial color="#475569" /></mesh>
      ) : base}
      {id === "kettle" && <group position={[0, 1.15, 0]}><mesh><sphereGeometry args={[0.24, 16, 12]} /><meshStandardMaterial color="#cbd5e1" metalness={0.7} roughness={0.25} /></mesh><mesh position={[0.25, 0.05, 0]} rotation={[0, 0, -0.9]}><cylinderGeometry args={[0.03, 0.05, 0.25, 8]} /><meshStandardMaterial color="#cbd5e1" metalness={0.7} /></mesh></group>}
      {id === "saffron" && <mesh position={[0, 1.2, 0]}><cylinderGeometry args={[0.16, 0.16, 0.34, 16]} /><meshStandardMaterial color="#fb923c" transparent opacity={0.8} /></mesh>}
      {id === "oven" && <group><mesh position={[0, 1.45, 0]}><boxGeometry args={[1.2, 0.9, 0.8]} /><meshStandardMaterial color="#292524" /></mesh><mesh position={[0, 1.45, 0.41]}><boxGeometry args={[0.8, 0.5, 0.02]} /><meshStandardMaterial color="#f97316" emissive="#ea580c" emissiveIntensity={0.6} /></mesh></group>}
      {id === "sweets" && <mesh position={[0, 1.25, 0]}><boxGeometry args={[1.2, 0.5, 0.7]} /><meshStandardMaterial color="#fde68a" transparent opacity={0.55} /></mesh>}
      {locked && <mesh position={[0, 1.4, 0.5]}><boxGeometry args={[1.3, 0.06, 0.06]} /><meshStandardMaterial color="#ef4444" /></mesh>}
    </group>
  );
}

// ---------------------------------------------------------------- the frame loop

function Scene({ live, controls, keys, day, upgrades, reno, onAction, look, snap }: {
  live: React.RefObject<Live>; controls: React.RefObject<Controls>; keys: React.RefObject<Set<string>>;
  day: number; upgrades: Record<string, number>; reno: Record<string, number>; onAction: React.RefObject<() => void>;
  look: AvatarLookProps; snap: Snapshot;
}) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const camX = useRef(0);
  const me = useRef<THREE.Group>(null);
  const groups = useRef<Record<number, THREE.Group | null>>({});
  const spots = useRef<Array<[number, number]>>([]);

  useFrame((_, raw) => {
    const s = live.current, dt = Math.min(raw, 0.05);
    if (!s || s.over) return;
    s.t += dt;
    // Move: the stick or the keys; up goes towards the stations.
    const k = keys.current;
    const ix = controls.current.x + (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0);
    const iy = controls.current.y + (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0);
    const len = Math.hypot(ix, iy);
    s.moving = len > 0.08;
    if (s.moving) {
      const vx = (ix / len) * SPEED * Math.min(1, len), vz = -(iy / len) * SPEED * Math.min(1, len);
      s.x = Math.min(MAX_X, Math.max(MIN_X, s.x + vx * dt));
      s.z = Math.min(MAX_Z, Math.max(MIN_Z, s.z + vz * dt));
      s.yaw = Math.atan2(vx, vz);
    }
    if (me.current) { me.current.position.set(s.x, 0, s.z); me.current.rotation.y = s.yaw; }
    // The camera: back far enough to fit the café's width on this screen; on a narrow (portrait) phone it shows about
    // two thirds of the café and slides sideways with you.
    const aspect = size.width / Math.max(1, size.height), narrow = aspect < 0.85;
    const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aspect;
    const d = Math.min(19, Math.max(10, (narrow ? 4.6 : 7) / halfTan));
    const wantX = narrow ? Math.max(-2.6, Math.min(2.6, s.x * 0.75)) : 0;
    camX.current += (wantX - camX.current) * Math.min(1, dt * 4);
    camera.position.set(camX.current, 0.4 + d * 0.634, -0.6 + d * 0.773);
    camera.lookAt(camX.current, 0.4, -0.6);

    // Customers: come in, wait (patience runs down), leave.
    const shiftLeft = s.len - s.t;
    s.spawnIn -= dt; s.vipIn -= dt;
    const free = SPOTS.map((_, i) => i).filter((i) => !s.customers.some((c) => c.spot === i && c.state !== "out"));
    const slot = Array.from({ length: SLOTS }, (_, i) => i).find((i) => !s.customers.some((c) => c.slot === i));
    if (shiftLeft > 6 && s.spawnIn <= 0 && free.length && slot !== undefined) {
      const menu = unlocked(day);
      const n = day >= D.twoItemsFrom && rnd() < 0.45 ? 2 : 1;
      const vip = s.vipIn <= 0 ? VIPS[Math.floor(rnd() * VIPS.length)] : null;
      if (vip) s.vipIn = 40 + rnd() * 20;
      const spot = free[Math.floor(rnd() * free.length)];
      const max = patienceFor(day, upgrades) * (vip ? 0.85 : 1) * (n === 2 ? 1.35 : 1) * (s.calm ? 1.3 : 1);
      const order = Array.from({ length: n }, () => menu[Math.floor(rnd() * menu.length)]);
      s.customers.push({ id: s.nextId++, look: lookOf(s.nextId + day * 3), spot, x: DOOR[0], z: DOOR[1], state: "in",
        order, patience: max, max, vip, mood: "ok", slot, value: order.reduce((a, o) => a + CFG.menu[o].coins, 0) });
      s.spawnIn = spawnEvery(day) * (0.75 + rnd() * 0.5);
    }
    for (const c of s.customers) {
      const tx = c.state === "out" ? DOOR[0] : SPOTS[c.spot], tz = c.state === "out" ? DOOR[1] : SPOT_Z;
      const dx = tx - c.x, dz = tz - c.z, d = Math.hypot(dx, dz);
      if (d > 0.05) { const step = Math.min(d, 1.8 * dt); c.x += (dx / d) * step; c.z += (dz / d) * step; }
      else if (c.state === "in") c.state = "wait";
      if (c.state === "wait") {
        c.patience -= dt;
        if (c.patience <= 0 || shiftLeft <= 0) {
          c.state = "out"; c.mood = "angry";
          if (shiftLeft > 0) {
            // A customer who walks out: a fine of walkoutPct of their order.
            const fine = Math.round(c.value * CFG.money.walkoutPct / 100);
            s.lost++; s.combo = 0; s.fines += fine;
            s.pops.push({ id: s.nextId++, text: `😠 Left! −${fine}`, at: s.t, x: c.x, z: c.z });
            gameAudio.sfx("error");
          }
        }
      }
      const g = groups.current[c.slot];
      if (g) { g.position.set(c.x, 0, c.z); g.rotation.y = c.state === "wait" ? Math.PI : Math.atan2(dx, dz); }
    }
    s.customers = s.customers.filter((c) => !(c.state === "out" && Math.hypot(c.x - DOOR[0], c.z - DOOR[1]) < 0.1));
    s.pops = s.pops.filter((p) => s.t - p.at < 1.6).slice(-POPS);

    // What you're next to: a station (in front of it) or a customer (across the counter).
    s.near = null;
    if (s.z < ST_FRONT + 0.45) {
      const st = STATIONS.reduce((a, b) => (Math.abs(b.x - s.x) < Math.abs(a.x - s.x) ? b : a));
      if (Math.abs(st.x - s.x) < 0.95) s.near = { kind: "station", id: st.id };
    } else if (s.z > MAX_Z - 0.5) {
      const c = s.customers.find((c) => c.state === "wait" && Math.abs(SPOTS[c.spot] - s.x) < 1.15);
      if (c) s.near = { kind: "customer", id: c.id };
    }
    if (k.has(" ") || k.has("e")) { k.delete(" "); k.delete("e"); onAction.current(); }

    // Where to go next: glowing circles (a customer you can serve, a dish that's ready, or what an order needs).
    const want = s.customers.filter((c) => c.state === "wait").flatMap((c) => c.order);
    const list: Array<[number, number]> = [];
    for (const c of s.customers) if (c.state === "wait" && c.order.some((o) => s.hands.includes(o))) list.push([SPOTS[c.spot], 0.15]);
    for (const st of STATIONS) {
      const x = s.stations[st.id];
      if (x.cook && x.cook !== "burnt" && s.t >= x.start + x.dur && want.includes(x.cook as Dish)) list.push([st.x, ST_FRONT]);
    }
    spots.current = list.slice(0, 6);
    s.spots = spots.current;

    if (s.t >= s.len) s.over = true;
  });

  return (
    <>
      <ambientLight intensity={0.6} />
      <directionalLight position={[4, 9, 6]} intensity={1.15} />
      <pointLight position={[0, 3.2, -1]} intensity={14} distance={12} color="#ffd79a" />
      <Cafe reno={reno} day={day} />
      {STATIONS.map((st) => <StationMesh key={st.id} id={st.id} x={st.x} locked={st.from > day} />)}
      {/* What's cooking on each station, with its progress */}
      {STATIONS.map((st) => {
        const x = snap.stations[st.id];
        return (
          <group key={`s-${st.id}`} position={[st.x, st.id === "oven" ? 1.92 : 1.03, ST_Z + 0.25]}>
            {x.cook && <ItemMesh kind={x.cook} />}
            <Html position={[0, st.id === "fridge" ? 1.3 : 0.75, 0]} center distanceFactor={13} zIndexRange={[20, 0]}>
              <div className="pointer-events-none flex flex-col items-center gap-0.5">
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-black whitespace-nowrap ${st.from > day ? "bg-slate-700 text-slate-300" : "bg-slate-950/80 text-white"}`}>{st.icon} {st.from > day ? `Day ${st.from}` : st.label}</span>
                {x.cook && x.progress < 1 && <span className="w-14 h-1.5 rounded-full bg-black/40 overflow-hidden"><span className="block h-full bg-amber-400" style={{ width: `${x.progress * 100}%` }} /></span>}
                {x.cook && x.progress >= 1 && x.cook !== "burnt" && <span className={`rounded-full px-1.5 text-[10px] font-black ${x.burn > 0.5 ? "bg-rose-500 text-white animate-pulse" : "bg-emerald-400 text-emerald-950"}`}>{x.burn > 0.5 ? "Burning!" : "Ready"}</span>}
                {x.cook === "burnt" && <span className="rounded-full px-1.5 text-[10px] font-black bg-stone-900 text-white">Burnt: tap to bin</span>}
              </div>
            </Html>
          </group>
        );
      })}
      <ActionSpots spots={spots} />
      <>
        <group ref={me}>
          <Suspense fallback={null}><CitizenAvatar look={look} animation={snap.moving ? "walk" : "idle"} pace={snap.moving ? SPEED : undefined} /></Suspense>
          {/* What you're carrying, held up in front */}
          {snap.hands.map((h, i) => <group key={i} position={[(i - (snap.hands.length - 1) / 2) * 0.26, 1.15 + i * 0.02, 0.38]}><ItemMesh kind={h} /></group>)}
        </group>
        {/* A fixed set of customer slots (their labels stay mounted; only what they show changes). */}
        {Array.from({ length: SLOTS }, (_, slot) => {
          const c = snap.customers.find((x) => x.slot === slot);
          return (
            <group key={slot} ref={(g) => { groups.current[slot] = g; }} visible={!!c} position={c ? [c.x, 0, c.z] : [DOOR[0], 0, DOOR[1]]}>
              {/* Each avatar loads on its own, so a new customer arriving never unmounts the others or the labels. */}
              {c && <Suspense fallback={null}><CitizenAvatar key={c.id} look={c.look} animation={c.state === "wait" ? "idle" : "walk"} pace={c.state === "wait" ? undefined : 1.8} /></Suspense>}
              <Html position={[0, 2.35, 0]} center distanceFactor={13} zIndexRange={[30, 10]}>
                <div className="pointer-events-none flex flex-col items-center gap-1">
                  {c?.vip && <span className="rounded-full bg-fuchsia-600 text-white text-[10px] font-black px-2 whitespace-nowrap">{CAST[c.vip]?.icon} {CAST[c.vip]?.name} · VIP</span>}
                  {c && c.state !== "out" && (
                    <>
                      <span className="rounded-2xl bg-white shadow-lg px-2 py-1 flex gap-1 text-2xl leading-none">{c.order.map((o, i) => <span key={i}>{ICON[o]}</span>)}</span>
                      <span className="w-16 h-1.5 rounded-full bg-black/30 overflow-hidden"><span className={`block h-full ${c.frac > 0.5 ? "bg-emerald-400" : c.frac > 0.25 ? "bg-amber-400" : "bg-rose-500"}`} style={{ width: `${c.frac * 100}%` }} /></span>
                    </>
                  )}
                  {c && c.state === "out" && <span className="text-3xl">{c.mood === "happy" ? "😋" : "😠"}</span>}
                </div>
              </Html>
            </group>
          );
        })}
      </>
      {/* Floating "+coins" texts: a fixed set, reused. */}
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

// ---------------------------------------------------------------- the HUD's view of the game

interface Snapshot {
  t: number; len: number; coins: number; waste: number; fines: number; served: number; lost: number; combo: number; moving: boolean; hands: Item[];
  stations: Record<StationId, { cook: Item | null; progress: number; burn: number }>;
  customers: Array<{ id: number; slot: number; look: AvatarLookProps; x: number; z: number; state: Customer["state"]; order: Dish[]; frac: number; vip: string | null; mood: Customer["mood"] }>;
  pops: Array<{ id: number; text: string; x: number; z: number; age: number }>;
  action: string | null; hint: string; over: boolean;
}

function snapshot(s: Live, day: number, up: Record<string, number>): Snapshot {
  const stations = Object.fromEntries(STATIONS.map((st) => {
    const x = s.stations[st.id];
    const progress = x.cook ? Math.min(1, (s.t - x.start) / Math.max(0.01, x.dur)) : 0;
    const burn = x.cook && x.cook !== "burnt" && progress >= 1 ? Math.min(1, (s.t - x.start - x.dur) / CFG.stations.burnAfter) : 0;
    return [st.id, { cook: x.cook, progress, burn }];
  })) as Snapshot["stations"];
  return {
    t: s.t, len: s.len, coins: s.coins, waste: s.waste, fines: s.fines, served: s.served, lost: s.lost, combo: s.combo, moving: s.moving, hands: [...s.hands], stations,
    customers: s.customers.map((c) => ({ id: c.id, slot: c.slot, look: c.look, x: c.x, z: c.z, state: c.state, order: [...c.order], frac: Math.max(0, c.patience / c.max), vip: c.vip, mood: c.mood })),
    pops: s.pops.map((p) => ({ id: p.id, text: p.text, x: p.x, z: p.z, age: s.t - p.at })),
    action: actionLabel(s, day, up), hint: hintFor(s, day), over: s.over,
  };
}

function actionLabel(s: Live, day: number, up: Record<string, number>): string | null {
  const n = s.near;
  if (!n) return null;
  if (n.kind === "customer") {
    const c = s.customers.find((x) => x.id === n.id);
    return c && c.order.some((o) => s.hands.includes(o)) ? "🤲 Serve" : null;
  }
  const st = STATIONS.find((x) => x.id === n.id)!, x = s.stations[n.id], full = s.hands.length >= capacity(up);
  if (st.from > day) return null;
  if (n.id === "bin") return s.hands.length ? `🗑️ Bin the ${NAME[s.hands[s.hands.length - 1]].toLowerCase()}` : null;
  if (n.id === "fridge") return full ? null : "🧀 Take cheese";
  if (n.id === "saffron") return s.hands.includes("karak") ? "🧡 Add saffron" : null;
  if (x.cook === "burnt") return "🗑️ Clear the burnt food";
  if (x.cook && s.t >= x.start + x.dur) return full ? null : `🤲 Take the ${NAME[x.cook].toLowerCase()}`;
  if (x.cook) return null;
  if (n.id === "kettle") return "🫖 Brew a karak";
  if (n.id === "sweets") return "🍩 Fry luqaimat";
  if (n.id === "oven") return s.hands.includes("cheese") && day >= CFG.menu.kunafa.from ? "🧀 Bake kunafa" : "🍕 Bake manakish";
  return null;
}

function hintFor(s: Live, day: number): string {
  if (s.t < 4 && !s.customers.length) return "Customers are coming in. Get ready!";
  const want = s.customers.filter((c) => c.state === "wait").flatMap((c) => c.order);
  if (!want.length) return "Waiting for customers…";
  if (want.some((o) => s.hands.includes(o))) return "Take it to the customer who ordered it.";
  const next = want[0];
  if (next === "saffron") return s.hands.includes("karak") ? "Add saffron to your karak at the saffron jar." : "Saffron karak: brew a karak, then add saffron.";
  if (next === "kunafa") return s.hands.includes("cheese") ? "Put the cheese in the oven to bake kunafa." : "Kunafa: take cheese from the fridge to the oven.";
  if (next === "karak") return "Brew a karak at the kettle.";
  if (next === "luqaimat") return "Fry luqaimat at the sweet stand.";
  if (next === "manakish") return day >= 2 ? "Bake a manakish in the oven." : "";
  return "";
}

// ---------------------------------------------------------------- the game

type Phase = "menu" | "play" | "continue" | "done";
interface Result {
  served: number; coins: number; stars: number; aed: number; nextDay: boolean; pack: boolean; paidOut: boolean;
  paid?: boolean; takings?: number; waste?: number; fines?: number; taken?: number; stock?: number; net?: number;
  chest?: { aed: number; level: number } | null; lives?: number; max?: number; nextAt?: string | null; balance?: number;
}
interface RushState {
  day: number; upgrades: Record<string, number>; best: Record<string, number>; stars: number; target: number; balance: number; paidToday: number; dailyPaid: number;
  stock: number; boosters: Record<string, number>; chests: number; lives: number; max: number; nextAt: string | null;
}
interface Shift { id: number; day: number; target: number; upgrades: Record<string, number>; paid: boolean; stock: number; boosters: string[]; extra: number; continues: number }
const TONE: Tone = { panel: "from-amber-900 to-stone-950", accent: "bg-amber-400", accentText: "text-amber-950", node: "bg-amber-700 text-white" };
const PER = CFG.aedPerCoin;
const stockFor = (target: number) => Math.ceil(target * CFG.money.stockPct / 100) * PER;

export function KarakRush({ onClose, reno = {}, demo }: { onClose: () => void; reno?: Record<string, number>;
  /** Development only (/dev/karak): play without the server, starting on this day. Nothing is saved or paid. */
  demo?: { day: number } }) {
  const { citizen } = useCitizen();
  const money = useMoney();
  const [state, setState] = useState<RushState | null>(null);
  const [phase, setPhase] = useState<Phase>("menu");
  const [shift, setShift] = useState<Shift | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useRef<Live>(freshLive(1));
  const controls = useRef<Controls>({ x: 0, y: 0 });
  const keys = useRef<Set<string>>(new Set());
  const [snap, setSnap] = useState<Snapshot>(() => snapshot(freshLive(1), 1, {}));
  const quality = useMemo(() => canvasQuality(), []);
  // Development only: the dev page's tests read and steer the game.
  useEffect(() => { if (demo) (window as unknown as { __KR: unknown }).__KR = { live, act }; });

  const load = useCallback(async () => {
    if (demo) {
      const d = lgDemo("karak", demo.day), day = Math.max(demo.day, d.level), target = CFG.days.targetStart + CFG.days.targetStep * (day - 1);
      setState({ day, upgrades: {}, best: {}, stars: 0, target, balance: d.balance, paidToday: d.paidToday, dailyPaid: d.dailyPaid,
        stock: stockFor(target), boosters: { ...d.boosters }, chests: d.chests, lives: d.lives, max: d.max, nextAt: d.nextAt });
      return;
    }
    const { data, error: e } = await supabase().rpc("karak_state");
    if (e) setError("Couldn't open the café. Try again."); else setState(data as RushState);
  }, []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current.add(e.key.toLowerCase());
    const up = (e: KeyboardEvent) => { const k = e.key.toLowerCase(); if (k !== " " && k !== "e") keys.current.delete(k); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  const day = shift?.day ?? state?.day ?? 1;
  const upgrades = useMemo(() => shift?.upgrades ?? state?.upgrades ?? {}, [shift, state]);

  // The HUD reads the game ~8 times a second.
  useEffect(() => {
    if (phase !== "play") return;
    const t = setInterval(() => setSnap(snapshot(live.current, day, upgrades)), 120);
    return () => clearInterval(t);
  }, [phase, day, upgrades]);

  /** The action button (or Space / E): whatever makes sense where you're standing. */
  const act = useRef<() => void>(() => {});
  // Kept current after each render (it reads the day and the upgrades).
  useEffect(() => { act.current = doAction; });
  const doAction = () => {
    const s = live.current, n = s.near;
    if (!n || s.over) return;
    const cap = capacity(upgrades);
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
        // Paid: the dishes, a tip for patience left (bigger with nicer décor; VIPs tip double) and the combo.
        const base = c.value;
        const frac = Math.max(0, c.patience / c.max);
        s.combo = s.t - s.lastServe <= CFG.comboSeconds ? s.combo + 1 : 1;
        s.lastServe = s.t;
        const tip = Math.round(base * 0.5 * frac * (1 + 0.2 * lvl(upgrades, "decor")) * (c.vip ? 2 : 1));
        const combo = (s.combo - 1) * CFG.comboBonus;
        const got = base + tip + combo;
        s.coins += got; s.served++;
        c.state = "out"; c.mood = "happy";
        s.pops.push({ id: s.nextId++, text: `+${got}${tip ? ` (tip ${tip})` : ""}${s.combo > 1 ? ` · combo ×${s.combo}` : ""}`, at: s.t, x: c.x, z: c.z });
        gameAudio.playCoinSound();
      }
      return;
    }
    const st = STATIONS.find((x) => x.id === n.id)!, x = s.stations[n.id];
    if (st.from > day) return;
    if (n.id === "bin") {
      if (s.hands.length) {
        const w = wasteOf(s.hands.pop()!);
        if (w) { s.waste += w; s.pops.push({ id: s.nextId++, text: `🗑️ Wasted −${w}`, at: s.t, x: s.x, z: s.z }); }
        gameAudio.playClickSound();
      }
      return;
    }
    if (n.id === "fridge") { if (s.hands.length < cap) { s.hands.push("cheese"); gameAudio.playClickSound(); } return; }
    if (n.id === "saffron") { const i = s.hands.indexOf("karak"); if (i >= 0) { s.hands[i] = "saffron"; gameAudio.playClickSound(); } return; }
    if (x.cook === "burnt") { x.cook = null; gameAudio.playClickSound(); return; }
    if (x.cook && s.t >= x.start + x.dur) { if (s.hands.length < cap) { s.hands.push(x.cook); x.cook = null; gameAudio.playClickSound(); } return; }
    if (x.cook) return;
    let make: Item | null = null;
    if (n.id === "kettle") make = "karak";
    else if (n.id === "sweets") make = "luqaimat";
    else if (n.id === "oven") {
      const ch = s.hands.indexOf("cheese");
      if (ch >= 0 && day >= CFG.menu.kunafa.from) { s.hands.splice(ch, 1); make = "kunafa"; } else if (day >= CFG.menu.manakish.from) make = "manakish";
    }
    if (!make) return;
    x.cook = make; x.start = s.t; x.dur = cookTime(n.id === "sweets" ? "sweets" : n.id, upgrades) * (make === "kunafa" ? 1.2 : 1);
    gameAudio.playClickSound();
  };

  // Burning: anything left ready for too long.
  useEffect(() => {
    if (phase !== "play") return;
    const t = setInterval(() => {
      const s = live.current;
      for (const st of STATIONS) {
        const x = s.stations[st.id];
        if (x.cook && x.cook !== "burnt" && x.cook !== "cheese" && s.t >= x.start + x.dur + CFG.stations.burnAfter) {
          const w = wasteOf(x.cook); s.waste += w; x.cook = "burnt";
          s.pops.push({ id: s.nextId++, text: `💨 Burnt −${w}`, at: s.t, x: st.x, z: ST_FRONT });
          gameAudio.sfx("error");
        }
      }
    }, 250);
    return () => clearInterval(t);
  }, [phase]);

  const start = async () => {
    setError(null);
    if (busy) return;
    setBusy(true);
    let data: unknown = null, e: { message?: string } | null = null;
    if (demo) {
      // The server's rules, in memory: lives, stock for a paid shift, boosters.
      const d = lgDemo("karak", demo.day);
      try {
        if (d.lives <= 0) throw { message: "no_lives" };
        const paid = d.paidToday < d.dailyPaid, stock = paid ? stockFor(state?.target ?? 100) : 0;
        if (d.balance < stock) throw { message: "not_enough_aed" };
        d.balance -= stock;
        const used = lgDemoBoosters(d, "karak", picked);
        if (paid) d.paidToday++;
        const ot = used.includes("overtime") ? (CFG.boosters.find((b) => b.id === "overtime") as { seconds?: number })?.seconds ?? 0 : 0;
        data = { shift: Date.now(), day: state?.day ?? demo.day, target: state?.target ?? 100, upgrades: {}, paid, stock, boosters: used, extra: ot };
      } catch (x) { e = x as { message?: string }; }
    } else ({ data, error: e } = await supabase().rpc("karak_start", { p_boosters: picked }));
    setBusy(false);
    if (e || !data) { setError(e ? errorText(e) : "Couldn't start the shift. Try again."); void load(); return; }
    const sh = data as { shift: number; day: number; target: number; upgrades: Record<string, number>; paid?: boolean; stock?: number; boosters?: string[]; extra?: number };
    setShift({ id: sh.shift, day: sh.day, target: sh.target, upgrades: sh.upgrades, paid: sh.paid ?? true, stock: sh.stock ?? 0, boosters: sh.boosters ?? [], extra: sh.extra ?? 0, continues: 0 });
    setPicked([]);
    emitGems();
    live.current = freshLive(sh.day, sh.boosters ?? [], sh.extra ?? 0);
    setSnap(snapshot(live.current, sh.day, sh.upgrades));
    setResult(null);
    setPhase("play");
    gameAudio.playConfirmSound();
  };

  const target = shift?.target ?? state?.target ?? 100;
  const starsFor = (coins: number) => (coins >= 2 * target ? 3 : coins * 2 >= 3 * target ? 2 : coins >= target ? 1 : 0);

  // The shift ends: the server checks it and pays.
  const ending = useRef(false);
  const finish = useCallback(() => {
    if (ending.current || !shift) return;
    ending.current = true;
    const s = live.current;
    const end = demo ? Promise.resolve({ data: demoEnd(shift, s, starsFor(s.coins)), error: null })
      : supabase().rpc("karak_end", { p_shift: shift.id, p_served: s.served, p_coins: s.coins, p_stars: starsFor(s.coins), p_waste: s.waste, p_fines: s.fines });
    void Promise.resolve(end).then(({ data, error: e }) => {
      ending.current = false;
      if (e) setError(/too_short/.test(e.message) ? "That shift was too short to count." : "Couldn't save the shift.");
      const r = (data as Result) ?? { served: s.served, coins: s.coins, stars: 0, aed: 0, nextDay: false, pack: false, paidOut: false };
      setResult(r);
      setPhase("done");
      emitGems();
      if ((r.net ?? 0) < 0 || !r.stars) gameAudio.sfx("lose"); else { gameAudio.playCoinSound(); gameAudio.sfx("win"); }
      void load();
    });
  }, [shift]); // eslint-disable-line react-hooks/exhaustive-deps
  // Time's up: short of the target, you're offered overtime (for AED) before the shift is counted.
  useEffect(() => {
    if (phase !== "play" || !snap.over || ending.current || !shift) return;
    const t = setTimeout(() => {
      if (starsFor(live.current.coins) === 0 && continuePrice(shift.continues) !== null) setPhase("continue"); else finish();
    }, 0);
    return () => clearTimeout(t);
  }, [snap.over, phase, shift]); // eslint-disable-line react-hooks/exhaustive-deps
  const overtime = async () => {
    if (!shift || busy) return;
    setBusy(true); setError(null);
    let secs = CFG.continueSeconds, e: { message?: string } | null = null;
    if (demo) {
      const d = lgDemo("karak"), price = continuePrice(shift.continues);
      if (price === null || d.balance < price) e = { message: "not_enough_aed" }; else d.balance -= price;
    } else {
      const r = await supabase().rpc("karak_continue", { p_shift: shift.id });
      e = r.error; if (r.data) secs = (r.data as { seconds: number }).seconds;
    }
    setBusy(false);
    if (e) { setError(errorText(e)); return; }
    emitGems();
    setShift({ ...shift, continues: shift.continues + 1 });
    if (state && demo) setState({ ...state, balance: lgDemo("karak").balance });
    const s = live.current; s.len += secs; s.over = false; s.spawnIn = 0.5;
    setSnap(snapshot(s, day, upgrades));
    setPhase("play");
    gameAudio.playConfirmSound();
  };

  const left = Math.max(0, Math.ceil(snap.len - snap.t));
  // Money so far this shift: takings less waste and walk-outs, less the stock you paid (paid shifts only).
  const netNow = shift?.paid ? (snap.coins - snap.waste - snap.fines) * PER - shift.stock : 0;
  const pct = Math.min(1, snap.coins / (2 * target));

  return (
    <main className="fixed inset-0 z-[70] bg-amber-950 select-none touch-none text-white">
      <Canvas frameloop="demand" dpr={quality.dpr} camera={{ position: [0, 8.6, 9.4], fov: 55, near: 0.1, far: 80 }} gl={{ powerPreference: quality.powerPreference }}><AdaptiveFrames idle={60} />
        <color attach="background" args={["#2a1a10"]} />
        <Scene live={live} controls={controls} keys={keys} day={day} upgrades={upgrades} reno={reno} onAction={act} look={citizen?.look ?? { gender: "woman" }} snap={snap} />
      </Canvas>

      {phase === "play" && (
        <>
          <div className="absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 flex items-start gap-2 pointer-events-none">
            <div className="rounded-2xl bg-black/70 px-3 py-2 flex-1 max-w-md">
              <div className="flex items-center justify-between text-xs font-black"><span>☕ Day {day}</span><span className="tabular-nums">⏱ {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span></div>
              <div className="mt-1 relative h-3 rounded-full bg-white/15 overflow-hidden">
                <div className="h-full bg-gradient-to-r from-amber-400 to-orange-500" style={{ width: `${pct * 100}%` }} />
                {[0.5, 0.75, 1].map((m, i) => <span key={m} className="absolute top-0 h-full w-0.5 bg-white/60" style={{ left: `${m * 100 - 0.5}%` }} title={`${i + 1} star`} />)}
              </div>
              <div className="mt-1 flex justify-between text-[11px] font-black"><span>🪙 {snap.coins} coins · {snap.served} served{snap.lost ? ` · ${snap.lost} left` : ""}</span><span>{"⭐".repeat(starsFor(snap.coins)) || `Target ${target}`}</span></div>
              {shift?.paid && (
                <div className="mt-0.5 flex justify-between text-[11px] font-black">
                  <span className="text-white/60">{snap.waste || snap.fines ? `Lost ${money((snap.waste + snap.fines) * PER)} to waste & walk-outs` : "No waste yet 👌"}</span>
                  <span className={netNow >= 0 ? "text-emerald-300" : "text-rose-300"}>{netNow >= 0 ? "+" : "−"}{money(Math.abs(netNow))}</span>
                </div>
              )}
            </div>
            <button onClick={() => { live.current.over = true; }} className="pointer-events-auto rounded-full bg-black/60 px-3 py-2 text-xs font-black">End shift</button>
          </div>
          {snap.hint && <p className="absolute z-[80] top-[calc(max(0.6rem,env(safe-area-inset-top))+5.2rem)] inset-x-0 text-center pointer-events-none"><span className="rounded-full bg-black/60 px-3 py-1 text-xs font-bold">{snap.hint}</span></p>}
          {snap.combo > 1 && <p className="absolute z-[80] top-1/3 inset-x-0 text-center text-3xl font-black text-amber-300 drop-shadow pointer-events-none animate-bounce">Combo ×{snap.combo}!</p>}
          <div className="absolute z-[80] left-3 bottom-[max(1rem,env(safe-area-inset-bottom))]"><MoveStick controls={controls} allowRun={false} label={false} /></div>
          <div className="absolute z-[80] right-4 bottom-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col items-end gap-2">
            <div className="flex gap-1">{Array.from({ length: capacity(upgrades) }, (_, i) => <span key={i} className="w-11 h-11 rounded-2xl bg-black/60 border border-white/20 flex items-center justify-center text-2xl">{snap.hands[i] ? ICON[snap.hands[i]] : ""}</span>)}</div>
            <button onPointerDown={(e) => { e.preventDefault(); act.current(); }} disabled={!snap.action}
              className={`min-w-[9rem] h-20 px-5 rounded-3xl text-base font-black shadow-2xl transition-transform active:scale-95 ${snap.action ? "bg-amber-400 text-amber-950" : "bg-white/15 text-white/40"}`}>
              {snap.action ?? "Walk to a station or a customer"}
            </button>
          </div>
        </>
      )}

      {phase === "menu" && (
        <Panel>
          {!state ? <p className="text-center py-10 text-white/60">{error ?? "Opening the café…"}</p> : state.lives <= 0 ? (
            <OutOfLives game="karak" nextAt={state.nextAt} balance={state.balance} tone={TONE} onBack={onClose}
              onRefill={async () => { try { await lgRefill("karak", !!demo); gameAudio.playConfirmSound(); void load(); } catch (x) { setError(errorText(x as { message?: string })); } }} />
          ) : (
            <>
              <div className="flex items-center justify-between"><LivesPill lives={state.lives} max={state.max} nextAt={state.nextAt} /><span className="text-xs font-black text-white/70">💳 {money(state.balance)}</span></div>
              <p className="text-center text-5xl">☕</p>
              <h1 className="text-center text-3xl font-black">Karak Rush · Day {state.day}</h1>
              <p className="text-center text-sm text-white/70">Serve as many customers as you can in {Math.round(CFG.shiftSeconds / 60 * 10) / 10} minutes. Target: {state.target} coins for ⭐, {Math.ceil(state.target * 1.5)} for ⭐⭐, {state.target * 2} for ⭐⭐⭐.</p>
              <MenuToday day={state.day} />
              {state.paidToday < state.dailyPaid ? (
                <div className="rounded-2xl bg-black/25 p-3 text-xs space-y-1">
                  <p className="font-black text-sm">💰 The money</p>
                  <p className="text-white/75">Stock for today: <b className="text-white">{money(state.stock)}</b>, paid when you open.</p>
                  <p className="text-white/75">Every coin you take = <b className="text-emerald-300">{money(PER)}</b>. A ⭐⭐⭐ shift makes about <b className="text-emerald-300">{money(state.target * 2 * PER - state.stock)}</b>.</p>
                  <p className="text-white/75">Burnt or binned food costs {CFG.money.wastePct}% of the dish. A customer who walks out: a fine of {CFG.money.walkoutPct}% of their order.</p>
                  <p className="text-white/50">No stars = you lose a ❤️ life. {state.dailyPaid - state.paidToday} paid shifts left today.</p>
                </div>
              ) : <p className="text-center text-xs text-white/60">You&apos;ve had today&apos;s paid shifts: these ones are free practice (no stock, no pay).</p>}
              <p className="text-sm font-black">Boosters for this shift</p>
              <BoosterPicker game="karak" owned={state.boosters} picked={picked} balance={state.balance - (state.paidToday < state.dailyPaid ? state.stock : 0)}
                onToggle={(id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))} />
              {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
              <button disabled={busy} onClick={() => void start()} className="w-full h-14 rounded-2xl bg-amber-400 text-amber-950 text-lg font-black disabled:opacity-50">
                Open the café ▶{state.paidToday < state.dailyPaid ? ` · ${money(state.stock + picked.reduce((a, id) => a + ((state.boosters[id] ?? 0) > 0 ? 0 : CFG.boosters.find((b) => b.id === id)?.aed ?? 0), 0))}` : ""}
              </button>
              {state.balance < state.stock && state.paidToday < state.dailyPaid && <a href="/wallet" className="block text-center rounded-2xl bg-emerald-500 text-emerald-950 py-3 text-sm font-black">💳 Not enough for stock · Get AED</a>}
              <Upgrades state={state} onBought={() => void load()} />
              <button onClick={onClose} className="w-full text-sm font-bold text-white/50">Back</button>
            </>
          )}
        </Panel>
      )}

      {phase === "continue" && shift && (
        <Panel>
          <ContinueOffer what={`⏱️ +${CFG.continueSeconds} s overtime`} price={continuePrice(shift.continues) ?? 0} balance={demo ? lgDemo("karak").balance : state?.balance ?? 0} busy={busy} tone={TONE}
            losing={shift.paid ? `a ❤️ life and your ${money(shift.stock)} stock` : "a ❤️ life"} onContinue={() => void overtime()} onGiveUp={finish} />
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
        </Panel>
      )}

      {phase === "done" && result && (
        <Panel>
          <p className="text-center text-5xl">{result.stars ? "⭐".repeat(result.stars) : "😅"}</p>
          <h2 className="text-center text-2xl font-black">{result.stars >= 3 ? "Perfect shift!" : result.stars ? "Shift done!" : "Not quite the target"}</h2>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat k="Served" v={String(result.served)} /><Stat k="Coins" v={String(result.coins)} /><Stat k="Walked out" v={String(snap.lost)} />
          </div>
          {result.paid !== false && result.net !== undefined ? (
            <MoneyLines net={result.net} lines={[
              { label: "Takings", aed: result.takings ?? 0 },
              { label: "Burnt & binned food", aed: -(result.waste ?? 0) },
              { label: "Walk-out fines", aed: -(result.fines ?? 0) },
              { label: "Stock", aed: -(result.stock ?? 0) },
            ]} />
          ) : <p className="text-center text-xs text-white/60">A practice shift: nothing paid or charged.</p>}
          {result.chest && <p className="rounded-2xl bg-fuchsia-500/25 text-fuchsia-100 text-center p-2 text-sm font-black">🎁 Chest for day {result.chest.level}: {money(result.chest.aed)} and one of each booster!</p>}
          {!result.stars && result.lives !== undefined && <p className="text-center text-sm font-black text-rose-300">💔 You lost a life · {result.lives}/{result.max} left</p>}
          {result.nextDay && <p className="rounded-2xl bg-emerald-500/20 text-emerald-200 text-center p-2 text-sm font-black">Day {day + 1} unlocked{CFG.menu && unlocked(day + 1).length > unlocked(day).length ? `: new dish, ${NAME[unlocked(day + 1).at(-1)!]}!` : "!"}</p>}
          {result.pack && <p className="text-center text-sm font-bold text-cyan-200">📒 You earned a sticker pack.</p>}
          {result.stars > 0 && <p className="text-center text-xs text-white/60">Your ⭐ unlock the café&apos;s story (Story tab).</p>}
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
          <button onClick={() => setPhase("menu")} className="w-full h-14 rounded-2xl bg-amber-400 text-amber-950 text-lg font-black">{result.nextDay ? `On to day ${day + 1} ▶` : "Try again ▶"}</button>
          <button onClick={onClose} className="w-full text-sm font-bold text-white/50">Back to the café</button>
        </Panel>
      )}
    </main>
  );
}

/** Development only: karak_end's money rules, in memory. */
function demoEnd(sh: Shift, s: Live, stars: number): Result {
  const d = lgDemo("karak");
  const takings = sh.paid ? s.coins * PER : 0, cost = sh.paid ? (s.waste + s.fines) * PER : 0;
  const aed = Math.max(0, takings - cost);
  const taken = cost > takings ? Math.min(cost - takings, sh.stock * CFG.money.maxLossX, Math.max(0, d.balance)) : 0;
  d.balance += aed - taken;
  const nextDay = stars >= 1 && sh.day === d.level;
  let chest = null;
  if (nextDay) { d.level++; chest = lgDemoChest(d, "karak", sh.day); }
  if (!stars) lgDemoLoseLife(d);
  return { served: s.served, coins: s.coins, stars, aed, nextDay, pack: false, paidOut: aed > 0, paid: sh.paid, takings, waste: s.waste * PER, fines: s.fines * PER,
    taken, stock: sh.stock, net: aed - taken - sh.stock, chest, lives: d.lives, max: d.max, nextAt: d.nextAt, balance: d.balance };
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-[100] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
      <div className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-[2rem] bg-gradient-to-b from-amber-900 to-stone-950 border border-amber-500/30 p-5 space-y-3 shadow-2xl">{children}</div>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return <div className="rounded-2xl bg-white/10 p-2"><p className="text-xl font-black">{v}</p><p className="text-[11px] text-white/60">{k}</p></div>;
}

function MenuToday({ day }: { day: number }) {
  return (
    <div className="flex flex-wrap justify-center gap-1.5">
      {DISHES.map((d) => (
        <span key={d} className={`rounded-full px-2.5 py-1 text-xs font-black ${CFG.menu[d].from <= day ? (CFG.menu[d].from === day && day > 1 ? "bg-emerald-400 text-emerald-950" : "bg-white/15") : "bg-white/5 text-white/30"}`}>
          {CFG.menu[d].icon} {CFG.menu[d].name}{CFG.menu[d].from === day && day > 1 ? " · NEW" : CFG.menu[d].from > day ? ` · day ${CFG.menu[d].from}` : ` · ${CFG.menu[d].coins}`}
        </span>
      ))}
    </div>
  );
}

function Upgrades({ state, onBought }: { state: RushState; onBought: () => void }) {
  const money = useMoney();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <section className="rounded-2xl bg-white/5 p-3 space-y-2">
      <p className="text-sm font-black">Upgrade your café · you have {money(state.balance)}</p>
      {CFG.upgrades.map((u) => {
        const l = lvl(state.upgrades, u.id), cost = u.costs[l];
        return (
          <div key={u.id} className="flex items-center gap-2">
            <span className="text-2xl">{u.icon}</span>
            <span className="flex-1 min-w-0"><span className="block text-sm font-black">{u.name} {u.costs.length > 1 ? `· level ${l}/${u.costs.length}` : l ? "· yours" : ""}</span><span className="block text-[11px] text-white/50">{u.about}</span></span>
            {cost !== undefined ? (
              <button disabled={state.balance < cost} onClick={async () => {
                const { error } = await supabase().rpc("karak_upgrade", { p_id: u.id });
                setMsg(error ? (/not_enough/.test(error.message) ? "Not enough money." : "Couldn't buy it.") : `${u.name} upgraded!`);
                if (!error) { gameAudio.playCoinSound(); emitGems(); onBought(); }
              }} className="h-9 px-3 rounded-xl bg-amber-400 text-amber-950 text-xs font-black disabled:opacity-40">{money(cost)}</button>
            ) : <span className="text-xs font-black text-emerald-300">Max</span>}
          </div>
        );
      })}
      {msg && <p className="text-xs text-white/70">{msg}</p>}
    </section>
  );
}
