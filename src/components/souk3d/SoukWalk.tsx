"use client";
/* eslint-disable react-hooks/immutability -- the frame loop moves the walk's live state, as in every scene here */

// The Souk you walk through: a covered market alley in your city (the Gold Souk in Dubai, Souq Waqif in Doha, the
// Abu Dhabi Souk). Other players' listings sit on the stalls, item on the counter, price and seller over it: walk up to
// a glowing circle and buy. Three merchants (game characters, always labelled "Merchant") each sell you one Store item
// a day that you don't have yet, and you haggle: make an offer and watch them react. Close to their secret limit and
// they come down; too low and they lose patience (☕); insult them and the price goes up; out of patience they shut
// up shop till tomorrow. Three golden lamps are hidden in the alley each day. Your own stall (by the entrance) is where
// you sell. Server: souk / buy_listing and souk_world / souk_haggle_* / souk_lamp
// (supabase/migrations/20270222000000_souk_walk.sql). Config: engagement.json → soukGame, market.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { CitizenAvatar } from "@/components/avatar/CitizenAvatar";
import { ROSTER, type AvatarLookProps } from "@/components/avatar/roster";
import { MoveStick, type Controls } from "@/components/street/StreetWorld";
import { ActionSpots } from "@/components/fly/AirportWalk";
import { useCitizen } from "@/lib/citizenStore";
import { useCurrentCity } from "@/lib/city/presence";
import { canvasQuality } from "@/lib/device";
import { supabase } from "@/lib/supabase/client";
import { useMoney } from "@/lib/money";
import { RARITY, emitGems, itemById, type StoreItem } from "@/lib/gems";
import { buyListing, type Listing, type Souk } from "@/lib/playloops";
import ENG from "@/data/engagement/engagement.json";
import { gameAudio } from "@/utils/gameAudio";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";

const SG = ENG.soukGame;
const WALK = 2.4, RUN = 4.6, PITCH = 3.2, STALL_X = 3.6;
const BOUNDS = { x1: -2.5, x2: 2.5, z1: -12.6, z2: 13.2 };
const ZS = Array.from({ length: 8 }, (_, i) => 11 - i * PITCH);
type Side = -1 | 1;
/** The 16 stalls: which side and how far down the alley. */
const STALLS: Array<{ side: Side; z: number }> = ZS.flatMap((z) => [{ side: -1 as Side, z }, { side: 1 as Side, z }]);
const MERCHANT_STALL: Record<string, number> = { saif: 4, mariam: 9, rashid: 12 };
const MY_STALL = 1, MORE_SPOT: [number, number] = [0, -12.4];
const THEME = {
  dubai: { wall: "#c9a56b", stone: "#d8c3a0", beam: "#6b4423", cloth: ["#b91c1c", "#1d4ed8", "#047857", "#c2410c", "#7c3aed"], light: "#ffcf7a" },
  "abu-dhabi": { wall: "#e9dfcf", stone: "#efe6d6", beam: "#8a6a45", cloth: ["#0f766e", "#b45309", "#1e40af", "#9f1239", "#4d7c0f"], light: "#ffe2a8" },
  doha: { wall: "#b38b5d", stone: "#c8aa82", beam: "#5b3a1e", cloth: ["#7f1d1d", "#92400e", "#14532d", "#1e3a8a", "#581c87"], light: "#ffc56b" },
} as const;
type CityKey = keyof typeof THEME;

export interface Merchant { id: string; item: string | null; price: number; ask: number; counter: number | null; patience: number; state: "open" | "deal" | "gone" | null; paid: number | null; session: number | null }
export interface SoukWorld { day: number; merchants: Merchant[]; lamps: number[] }
type Spot = { kind: "listing"; l: Listing; stall: number } | { kind: "merchant"; m: Merchant; stall: number } | { kind: "mine"; stall: number } | { kind: "more" };
interface Live { x: number; z: number; yaw: number; moving: boolean; running: boolean; t: number; focus: [number, number] | null; lampsLeft: boolean[]; found: number[] }

const rnd = () => Math.random();
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967295; };
/** Where today's lamps are hidden: tucked against the stalls, a different place every day. */
export const lampSpots = (day: number): Array<[number, number]> =>
  Array.from({ length: SG.lamps.count }, (_, i) => [(hash(`${day}x${i}`) < 0.5 ? -1 : 1) * 2.35, 12 - (i + hash(`${day}z${i}`)) * (24 / SG.lamps.count)]);
const stallFront = (k: number): [number, number] => [STALLS[k].side * 2.15, STALLS[k].z];
const MERCHANT_LOOK = (id: string): AvatarLookProps => {
  const m = SG.merchants.find((x) => x.id === id); const r = ROSTER.find((x) => x.id === m?.look) ?? ROSTER[0];
  return { gender: r.gender, preset: r.id };
};
const colorOf = (it: StoreItem | null) => it?.look?.color ?? it?.look?.bg?.match(/#[0-9a-f]{6}/i)?.[0] ?? (it ? RARITY[it.rarity].color : "#a8a29e");

function blocked(x: number, z: number) { return x < BOUNDS.x1 || x > BOUNDS.x2 || z < BOUNDS.z1 || z > BOUNDS.z2; }

// ---------------------------------------------------------------- what an item looks like on a counter
function ItemModel({ id, t }: { id: string; t?: number }) {
  const it = itemById(id), c = colorOf(it), rar = it ? RARITY[it.rarity].color : "#64748b", kind = it?.kind ?? id.split(":")[0];
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}><circleGeometry args={[0.34, 24]} /><meshBasicMaterial color={rar} transparent opacity={0.55} toneMapped={false} /></mesh>
      {kind === "tag" && <mesh position={[0, 0.16, 0]} rotation={[-0.3, 0, 0]}><boxGeometry args={[0.55, 0.2, 0.04]} /><meshStandardMaterial color={c} metalness={0.3} roughness={0.4} /></mesh>}
      {kind === "frame" && <mesh position={[0, 0.25, 0]}><torusGeometry args={[0.2, 0.05, 10, 28]} /><meshStandardMaterial color={c} metalness={0.8} roughness={0.25} /></mesh>}
      {kind === "title" && <group position={[0, 0.1, 0]} rotation={[0, 0, Math.PI / 2]}><mesh><cylinderGeometry args={[0.07, 0.07, 0.46, 12]} /><meshStandardMaterial color="#f5ecd7" /></mesh>{[-0.25, 0.25].map((y) => <mesh key={y} position={[0, y, 0]}><cylinderGeometry args={[0.09, 0.09, 0.04, 12]} /><meshStandardMaterial color="#d4af37" metalness={0.8} /></mesh>)}</group>}
      {kind === "paint" && <group position={[0, 0.14, 0]}><mesh><cylinderGeometry args={[0.13, 0.13, 0.26, 16]} /><meshStandardMaterial color="#cbd5e1" metalness={0.7} roughness={0.3} /></mesh><mesh position={[0, 0.02, 0]}><cylinderGeometry args={[0.135, 0.135, 0.12, 16]} /><meshStandardMaterial color={c} /></mesh></group>}
      {kind === "emote" && <mesh position={[0, 0.3 + Math.sin((t ?? 0) * 2) * 0.03, 0]}><icosahedronGeometry args={[0.15, 1]} /><meshStandardMaterial color={rar} emissive={rar} emissiveIntensity={0.7} /></mesh>}
      {!["tag", "frame", "title", "paint", "emote"].includes(kind) && <mesh position={[0, 0.22, 0]}><octahedronGeometry args={[0.16]} /><meshStandardMaterial color={rar} emissive={rar} emissiveIntensity={0.5} /></mesh>}
    </group>
  );
}

// ---------------------------------------------------------------- the alley
function Alley({ theme }: { theme: (typeof THEME)[CityKey] }) {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[12, 30]} /><meshStandardMaterial color={theme.stone} roughness={0.95} /></mesh>
      {/* A runner of carpet down the middle */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]}><planeGeometry args={[1.3, 26]} /><meshStandardMaterial color="#7f1d1d" roughness={1} /></mesh>
      {[-1, 1].map((s) => <mesh key={s} position={[s * 5.2, 2.4, 0]}><boxGeometry args={[0.4, 4.8, 30]} /><meshStandardMaterial color={theme.wall} roughness={0.9} /></mesh>)}
      {/* The far wall with its arch, and the entrance arch */}
      <mesh position={[0, 2.4, -14.2]}><boxGeometry args={[10.4, 4.8, 0.4]} /><meshStandardMaterial color={theme.wall} /></mesh>
      {[13.9, -13.95].map((z) => (
        <group key={z} position={[0, 0, z]}>
          {[-1, 1].map((s) => <mesh key={s} position={[s * 2.9, 1.9, 0]}><boxGeometry args={[0.5, 3.8, 0.5]} /><meshStandardMaterial color={theme.wall} /></mesh>)}
          <mesh position={[0, 3.8, 0]}><torusGeometry args={[2.9, 0.25, 8, 24, Math.PI]} /><meshStandardMaterial color={theme.wall} /></mesh>
        </group>
      ))}
      {/* Wooden beams overhead, with lanterns hanging between them */}
      {Array.from({ length: 10 }, (_, i) => <mesh key={i} position={[0, 4.6, 12.8 - i * 2.85]}><boxGeometry args={[10.4, 0.22, 0.28]} /><meshStandardMaterial color={theme.beam} /></mesh>)}
      {Array.from({ length: 9 }, (_, i) => (
        <group key={i} position={[(i % 2 ? 1.4 : -1.4), 4.15, 11.4 - i * 2.85]}>
          <mesh position={[0, 0.25, 0]}><cylinderGeometry args={[0.01, 0.01, 0.5, 4]} /><meshBasicMaterial color="#1c1917" /></mesh>
          <mesh><cylinderGeometry args={[0.09, 0.12, 0.26, 6]} /><meshStandardMaterial color="#b45309" emissive={theme.light} emissiveIntensity={0.9} /></mesh>
          <mesh position={[0, 0.16, 0]}><coneGeometry args={[0.1, 0.1, 6]} /><meshStandardMaterial color="#78350f" metalness={0.6} /></mesh>
        </group>
      ))}
    </group>
  );
}

function Stall({ k, theme, spot, t }: { k: number; theme: (typeof THEME)[CityKey]; spot: Spot | null; t: number }) {
  const { side, z } = STALLS[k];
  const cloth = theme.cloth[(k * 3) % theme.cloth.length];
  const merchant = spot?.kind === "merchant";
  const item = spot?.kind === "listing" ? spot.l.item : spot?.kind === "merchant" ? spot.m.item : null;
  return (
    <group position={[side * STALL_X, 0, z]}>
      {/* Counter, shelves behind it, and the striped awning */}
      <mesh position={[-side * 0.55, 0.45, 0]} castShadow><boxGeometry args={[0.7, 0.9, 2.5]} /><meshStandardMaterial color={merchant ? "#78350f" : "#8b5a2b"} roughness={0.8} /></mesh>
      <mesh position={[side * 1.1, 1.3, 0]}><boxGeometry args={[0.5, 2.6, 2.7]} /><meshStandardMaterial color="#5c3d1e" /></mesh>
      {[0.8, 1.5, 2.2].map((y) => <mesh key={y} position={[side * 0.8, y, 0]}><boxGeometry args={[0.22, 0.05, 2.6]} /><meshStandardMaterial color="#a0703f" /></mesh>)}
      {/* Wares on the shelves: pots, cloth bolts, spice heaps */}
      {[-0.8, 0, 0.8].map((dz, i) => <mesh key={dz} position={[side * 0.8, 0.95 + (i % 2) * 0.7, dz]}><sphereGeometry args={[0.13, 10, 8]} /><meshStandardMaterial color={theme.cloth[(k + i) % theme.cloth.length]} /></mesh>)}
      <mesh position={[-side * 0.2, 3.05, 0]} rotation={[0, 0, side * 0.32]}><boxGeometry args={[2.2, 0.05, 2.7]} /><meshStandardMaterial color={cloth} side={THREE.DoubleSide} /></mesh>
      {merchant && <>
        {/* Merchants' stalls: a carpet hung up front and a brass lamp */}
        <mesh position={[side * 0.86, 1.6, 0]}><boxGeometry args={[0.02, 1.8, 1.4]} /><meshStandardMaterial color="#991b1b" /></mesh>
        <mesh position={[side * 0.85, 1.6, 0]}><boxGeometry args={[0.03, 1.4, 1.0]} /><meshStandardMaterial color="#d97706" /></mesh>
        <pointLight position={[-side * 0.8, 2.2, 0]} intensity={4} distance={4.5} color={theme.light} />
      </>}
      {item && <group position={[-side * 0.55, 0.9, 0]}><ItemModel id={item} t={t} /></group>}
    </group>
  );
}

function Lamp({ i, at, live }: { i: number; at: [number, number]; live: React.RefObject<Live> }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => { const g = ref.current, s = live.current; if (!g || !s) return; g.visible = s.lampsLeft[i]; g.rotation.y = s.t * 1.5 + i; g.position.y = 0.25 + Math.sin(s.t * 2.5 + i) * 0.05; });
  return (
    <group ref={ref} position={[at[0], 0.25, at[1]]}>
      <mesh scale={[1.6, 0.7, 1]}><sphereGeometry args={[0.14, 14, 10]} /><meshStandardMaterial color="#fbbf24" metalness={0.9} roughness={0.2} emissive="#b45309" emissiveIntensity={0.6} /></mesh>
      <mesh position={[0.26, 0.04, 0]} rotation={[0, 0, -0.8]}><coneGeometry args={[0.04, 0.22, 8]} /><meshStandardMaterial color="#fbbf24" metalness={0.9} /></mesh>
      <mesh position={[0, 0.13, 0]}><sphereGeometry args={[0.05, 8, 6]} /><meshStandardMaterial color="#fde68a" metalness={0.9} /></mesh>
      <pointLight intensity={2.5} distance={2.5} color="#fbbf24" />
    </group>
  );
}

/** Over each stall: what's on it. Only the ones near you show, so the alley stays readable. */
function Label({ at, children, live, range = 6.5 }: { at: [number, number, number]; children: React.ReactNode; live: React.RefObject<Live>; range?: number }) {
  const el = useRef<HTMLDivElement>(null);
  useFrame(() => { const s = live.current, d = el.current; if (!s || !d) return; const show = Math.hypot(s.x - at[0], s.z - at[2]) < range && !s.focus; d.style.display = show ? "block" : "none"; });
  return <Html center position={at} zIndexRange={[30, 0]} style={{ pointerEvents: "none" }}><div ref={el} style={{ display: "none" }}>{children}</div></Html>;
}

function Scene({ live, controls, keys, spots, theme, lamps, look, moving, running, anims, onNear, onLamp }: {
  live: React.RefObject<Live>; controls: React.RefObject<Controls>; keys: React.RefObject<Set<string>>; spots: Array<Spot | null>;
  theme: (typeof THEME)[CityKey]; lamps: Array<[number, number]>; look: AvatarLookProps; moving: boolean; running: boolean;
  anims: Record<string, "idle" | "talk" | "clap" | "wave" | "angry_walk">; onNear: React.RefObject<(i: number | null) => void>; onLamp: React.RefObject<(i: number) => void>;
}) {
  const camera = useThree((s) => s.camera);
  const me = useRef<THREE.Group>(null);
  const near = useRef<number | null>(null);
  const circles = useRef<Array<[number, number]>>([]);
  const [t, setT] = useState(0);
  const tick = useRef(0);
  const camTo = useMemo(() => new THREE.Vector3(), []), lookAt = useMemo(() => new THREE.Vector3(), []), lookNow = useMemo(() => new THREE.Vector3(0, 1, 8), []);
  const fronts = useMemo(() => spots.map((sp, k) => (sp === null ? null : sp.kind === "more" ? MORE_SPOT : stallFront(sp.stall ?? k))), [spots]);
  useFrame((_, raw) => {
    const s = live.current, dt = Math.min(raw, 0.05);
    if (!s) return;
    s.t += dt;
    tick.current += dt; if (tick.current > 0.25) { tick.current = 0; setT(s.t); }
    if (!s.focus) {
      const k = keys.current;
      const ix = controls.current.x + (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0);
      const iy = controls.current.y + (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0);
      const len = Math.hypot(ix, iy);
      s.moving = len > 0.08; s.running = s.moving && (k.has("shift") || !!controls.current.sprint);
      if (s.moving) {
        const sp = (s.running ? RUN : WALK) * Math.min(1, len), vx = (ix / len) * sp, vz = -(iy / len) * sp;
        if (!blocked(s.x + vx * dt, s.z)) s.x += vx * dt;
        if (!blocked(s.x, s.z + vz * dt)) s.z += vz * dt;
        s.yaw = Math.atan2(vx, vz);
      }
    } else s.moving = false;
    // Lamps: walk over one to pick it up.
    lamps.forEach(([lx, lz], i) => { if (s.lampsLeft[i] && Math.hypot(s.x - lx, s.z - lz) < 0.7) { s.lampsLeft[i] = false; onLamp.current(i); } });
    // The nearest place you can do something, and circles on the ones close by.
    let best: number | null = null, bd = 1.15;
    const list: Array<[number, number, number]> = [];
    fronts.forEach((f, i) => { if (!f) return; const d = Math.hypot(s.x - f[0], s.z - f[1]); list.push([f[0], f[1], d]); if (d < bd) { bd = d; best = i; } });
    circles.current = list.sort((a, b) => a[2] - b[2]).slice(0, 8).map(([x, z]) => [x, z]);
    if (best !== near.current) { near.current = best; onNear.current(best); }
    if (me.current) { me.current.position.set(s.x, 0, s.z); me.current.rotation.y = s.yaw; }
    // Camera: over your shoulder down the alley; when haggling, round to face the merchant.
    if (s.focus) { const [fx, fz] = s.focus, side = Math.sign(fx); camTo.set(fx - side * 3.4, 2.2, fz + 1.6); lookAt.set(fx, 1.45, fz); }
    else { camTo.set(s.x * 0.55, 4.6, s.z + 5.8); lookAt.set(s.x * 0.7, 1, s.z - 2.5); }
    camera.position.lerp(camTo, Math.min(1, dt * 3)); lookNow.lerp(lookAt, Math.min(1, dt * 4)); camera.lookAt(lookNow);
  });
  return (
    <>
      <color attach="background" args={["#2a1a0e"]} />
      <fog attach="fog" args={["#2a1a0e", 16, 34]} />
      <hemisphereLight args={["#ffe7c2", "#3b2412", 0.75]} />
      <directionalLight position={[3, 10, 4]} intensity={0.7} color="#ffe2b0" castShadow />
      {[9, 2, -5, -11].map((z) => <pointLight key={z} position={[0, 3.4, z]} intensity={9} distance={9} color={theme.light} />)}
      <Alley theme={theme} />
      {STALLS.map((_, k) => <Stall key={k} k={k} theme={theme} t={t} spot={spots.find((sp) => sp && sp.kind !== "more" && sp.stall === k) ?? null} />)}
      {lamps.map((at, i) => <Lamp key={i} i={i} at={at} live={live} />)}
      <ActionSpots spots={circles} />
      {/* The notice board at the end: more stalls than fit in the alley */}
      <group position={[0, 0, -13.7]}><mesh position={[0, 1.4, 0]}><boxGeometry args={[1.8, 1.2, 0.08]} /><meshStandardMaterial color="#78350f" /></mesh><mesh position={[0, 1.4, 0.05]}><boxGeometry args={[1.6, 1, 0.02]} /><meshStandardMaterial color="#f5ecd7" /></mesh></group>
      {spots.map((sp, i) => {
        if (!sp) return null;
        if (sp.kind === "more") return <Label key={i} live={live} at={[0, 2.4, -13.6]}><Tag>📜 All stalls &amp; selling</Tag></Label>;
        const fz = STALLS[sp.stall].z, side = STALLS[sp.stall].side;
        if (sp.kind === "listing") return <Label key={i} live={live} at={[side * 2.95, 1.75, fz]}><ListingTag l={sp.l} /></Label>;
        if (sp.kind === "mine") return <Label key={i} live={live} at={[side * 2.95, 2, fz]}><Tag tone="mine">🏷️ Your stall: sell here</Tag></Label>;
        const def = SG.merchants.find((x) => x.id === sp.m.id)!;
        return (
          <group key={i}>
            <group position={[side * 4.05, 0, fz]} rotation={[0, -side * Math.PI / 2, 0]}>
              <Suspense fallback={null}><CitizenAvatar look={MERCHANT_LOOK(sp.m.id)} animation={anims[sp.m.id] ?? (sp.m.state === "gone" ? "idle" : "talk")} /></Suspense>
            </group>
            <Label live={live} at={[side * 3.6, 2.55, fz]} range={8}><Tag tone="merchant">🧳 Merchant · {def.name}<br /><span style={{ fontWeight: 600, opacity: 0.8 }}>{sp.m.state === "deal" ? "Sold to you today ✓" : sp.m.state === "gone" ? "Closed till tomorrow" : def.trade}</span></Tag></Label>
          </group>
        );
      })}
      <group ref={me}><Suspense fallback={null}><CitizenAvatar look={look} animation={moving ? "walk" : "idle"} pace={moving ? (running ? RUN : WALK) : undefined} /></Suspense></group>
    </>
  );
}

function Tag({ children, tone }: { children: React.ReactNode; tone?: "mine" | "merchant" }) {
  return <div className={`whitespace-nowrap text-center rounded-xl px-2.5 py-1 text-[11px] font-black shadow-lg ${tone === "merchant" ? "bg-amber-900/90 text-amber-100 ring-1 ring-amber-400/60" : tone === "mine" ? "bg-emerald-500 text-zinc-950" : "bg-black/75 text-white"}`}>{children}</div>;
}
function ListingTag({ l }: { l: Listing }) {
  const money = useMoney();
  const it = itemById(l.item);
  return <Tag><span style={{ color: it ? RARITY[it.rarity].color : undefined, filter: "brightness(1.6)" }}>{it?.name ?? l.item}{l.serial ? ` #${l.serial}` : ""}</span><br />{money(l.price)} · @{l.seller}</Tag>;
}

// ---------------------------------------------------------------- the haggle
type Mood = "greet" | "counter" | "low" | "insult" | "deal" | "gone";
const LINES: Record<Mood, string[]> = {
  greet: ["Ahlan wa sahlan! For you, my friend, a special price.", "Welcome, welcome! Look how it shines. Make me an offer.", "Habibi, you have a good eye. This one is the best in the Souk."],
  counter: ["Hmm… you drive a hard bargain. I can do {p}.", "For you only: {p}. My children must eat too!", "Yalla, {p}. That's almost what I paid for it."],
  low: ["Too low! Do you want me to close my shop?", "No, no, no. Think again, my friend.", "Ha! Even my camel wouldn't take that."],
  insult: ["Wallah! That is an insult. Now the price goes up!", "You insult my family's shop! {p}, and be quick.", "Astaghfirullah… {p}. Don't test me."],
  deal: ["Mabrook! A pleasure doing business.", "Deal! Wear it well, habibi.", "Done! Tell your friends where you found it."],
  gone: ["Enough! Come back tomorrow, habibi.", "My patience is finished for today. Ma'a salama!"],
};
const line = (m: Mood, n: number, p: string) => LINES[m][n % LINES[m].length].replace("{p}", p);

/** Demo only (no server): the same rules as souk_haggle_offer, on this device. */
function demoOffer(h: { ask: number; floor: number; counter: number; patience: number; give: number }, offer: number) {
  const near = Math.ceil(h.ask * SG.closeEnoughPct / 100), warm = Math.round(Math.max(0, Math.min(1, (offer - h.floor * 0.5) / (h.floor * 0.5))) * 4);
  const r1000 = (n: number) => Math.round(n / 1000) * 1000;
  if (offer >= h.counter || (offer >= h.floor && h.counter - offer <= near)) return { state: "deal" as const, price: Math.min(offer, h.counter), counter: Math.min(offer, h.counter), patience: h.patience, warmth: 4 };
  if (offer >= h.floor && h.patience <= 1) return { state: "deal" as const, price: offer, counter: offer, patience: h.patience, warmth: 4 };
  let state: Mood = "counter", c = h.counter, p = h.patience;
  if (offer >= h.floor) { p -= 1; c = Math.max(h.floor, r1000(h.counter - (h.counter - offer) * h.give)); }
  else if (offer >= h.floor * SG.lowballPct / 100) { state = "low"; p -= 1; }
  else { state = "insult"; p -= 2; c = Math.min(h.ask, r1000(h.counter * (1 + SG.raisePct / 100))); }
  if (p <= 0) state = "gone";
  return { state, counter: c, patience: Math.max(0, p), warmth: warm, price: null as number | null };
}

function HaggleSheet({ m, demo, onClose, onDone, setAnim }: {
  m: Merchant; demo: boolean; onClose: () => void; onDone: () => void; setAnim: (a: "idle" | "talk" | "clap" | "wave" | "angry_walk") => void;
}) {
  const money = useMoney();
  const def = SG.merchants.find((x) => x.id === m.id)!;
  const it = itemById(m.item);
  const [sess, setSess] = useState<{ id: number; ask: number; counter: number; patience: number } | null>(null);
  const demoH = useRef<{ ask: number; floor: number; counter: number; patience: number; give: number } | null>(null);
  const [mood, setMood] = useState<Mood>(m.state === "gone" ? "gone" : m.state === "deal" ? "deal" : "greet");
  const [warmth, setWarmth] = useState<number | null>(null);
  const [offer, setOffer] = useState(0);
  const [n, setN] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [paid, setPaid] = useState<number | null>(m.paid);

  useEffect(() => {
    if (m.state === "deal" || m.state === "gone" || !m.item) return;
    let live = true;
    void (async () => {
      if (demo) {
        const floor = Math.round(m.price * (SG.floorMin + rnd() * (SG.floorMax - SG.floorMin)) / 1000) * 1000;
        demoH.current = { ask: m.ask, floor, counter: m.ask, patience: def.patience, give: def.give };
        if (live) { setSess({ id: 0, ask: m.ask, counter: m.ask, patience: def.patience }); setOffer(Math.round(m.ask * 0.7 / 1000) * 1000); }
        return;
      }
      const { data, error } = await supabase().rpc("souk_haggle_start", { p_merchant: m.id });
      if (!live) return;
      if (error || !data) { setErr(/done_today/.test(error?.message ?? "") ? "You've already done business today." : /nothing_new/.test(error?.message ?? "") ? "You already own everything they sell!" : "They're busy. Try again."); return; }
      const d = data as { session: number; ask: number; counter: number; patience: number };
      setSess({ id: d.session, ask: d.ask, counter: d.counter, patience: d.patience });
      setOffer(Math.round(d.counter * 0.7 / 1000) * 1000);
    })();
    setAnim("wave"); const t = setTimeout(() => setAnim("talk"), 1600);
    return () => { live = false; clearTimeout(t); };
  }, [m.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const react = (state: Mood) => {
    setMood(state); setN((x) => x + 1);
    setAnim(state === "deal" ? "clap" : state === "insult" || state === "gone" ? "angry_walk" : state === "low" ? "idle" : "talk");
    if (state === "deal") { gameAudio.playCoinSound(); try { navigator.vibrate?.([30, 40, 30]); } catch { /* */ } }
    else gameAudio.playClickSound();
  };
  const send = async (take: boolean) => {
    if (!sess || busy) return;
    setBusy(true); setErr(null);
    let r: { state: Mood; counter?: number; patience?: number; warmth?: number; price?: number | null } | null = null;
    if (demo && demoH.current) {
      const h = demoH.current;
      const x = take ? { state: "deal" as const, price: h.counter, counter: h.counter, patience: h.patience, warmth: 4 } : demoOffer(h, offer);
      h.counter = x.counter; h.patience = x.patience; r = x;
    } else {
      const { data, error } = take ? await supabase().rpc("souk_haggle_take", { p_session: sess.id }) : await supabase().rpc("souk_haggle_offer", { p_session: sess.id, p_offer: offer });
      if (error) setErr(/not_enough/.test(error.message) ? "You don't have enough AED for that." : "That didn't go through. Try again.");
      else r = data as typeof r;
    }
    setBusy(false);
    if (!r) return;
    react(r.state);
    if (r.warmth !== undefined) setWarmth(r.warmth);
    if (r.state === "deal") { setPaid(r.price ?? sess.counter); if (!demo) emitGems(); onDone(); }
    else { const c = r.counter ?? sess.counter; setSess({ ...sess, counter: c, patience: r.patience ?? sess.patience }); setOffer((o) => Math.min(o, c)); if (r.state === "gone") onDone(); }
  };

  const counter = sess?.counter ?? m.counter ?? m.ask, ask = sess?.ask ?? m.ask, minO = Math.round(ask * 0.3 / 1000) * 1000;
  const done = mood === "deal" || mood === "gone";
  return (
    <div className="absolute inset-x-0 bottom-0 z-[100] flex justify-center">
      <div className="w-full sm:max-w-md rounded-t-[2rem] bg-gradient-to-b from-amber-950 to-stone-950 border-t border-amber-500/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3 max-h-[66dvh] overflow-y-auto">
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <p className="text-[10px] font-black uppercase tracking-widest text-amber-400">Merchant · a Souk character</p>
            <p className="text-lg font-black leading-tight">{def.name}</p>
          </div>
          {!done && sess && <p className="text-lg" aria-label={`Patience ${sess.patience}`}>{"☕".repeat(sess.patience)}<span className="opacity-25">{"☕".repeat(Math.max(0, def.patience - sess.patience))}</span></p>}
        </div>
        <p className="rounded-2xl rounded-tl-none bg-amber-100 text-amber-950 px-3 py-2 text-sm font-bold">“{err && !sess ? err : line(mood, n, money(counter))}”</p>
        {it && (
          <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3">
            <span className="w-10 h-10 rounded-xl flex items-center justify-center text-lg" style={{ background: colorOf(it) }}>{({ tag: "🏷️", title: "🎖️", frame: "🖼️", emote: "💃", paint: "🎨" } as Record<string, string>)[it.kind] ?? "✨"}</span>
            <div className="flex-1 min-w-0">
              <p className="font-black text-sm truncate">{it.name}</p>
              <p className="text-[11px]" style={{ color: RARITY[it.rarity].color, filter: "brightness(1.5)" }}>{RARITY[it.rarity].label} · in the Store {money(m.price)}</p>
            </div>
            <div className="text-right"><p className="text-[10px] text-white/50">{done ? "Paid" : "Their price"}</p><p className="font-black text-amber-300 tabular-nums">{money(done && paid ? paid : counter)}</p></div>
          </div>
        )}
        {mood === "deal" && <p className="text-center font-black text-emerald-300">It&apos;s yours! {paid && m.price > paid ? `You saved ${money(m.price - paid)} on the Store price.` : ""}</p>}
        {!done && sess && (
          <>
            {warmth !== null && (
              <div>
                <p className="text-[10px] font-bold text-white/60 mb-1">How close you are to what they&apos;ll accept</p>
                <div className="grid grid-cols-5 gap-1">{["#3b82f6", "#22d3ee", "#facc15", "#f97316", "#ef4444"].map((c, i) => <span key={i} className="h-2 rounded-full" style={{ background: i <= warmth ? c : "rgba(255,255,255,0.1)" }} />)}</div>
              </div>
            )}
            <div>
              <div className="flex items-center justify-between text-xs font-bold"><span className="text-white/60">Your offer</span><span className="text-xl font-black tabular-nums">{money(offer, true)}</span></div>
              <input type="range" min={minO} max={counter} step={1000} value={Math.min(offer, counter)} onChange={(e) => setOffer(Number(e.target.value))} className="w-full accent-amber-400" aria-label="Your offer" />
              <div className="flex gap-1.5">{[0.9, 0.8, 0.7, 0.6].map((f) => <button key={f} onClick={() => setOffer(Math.round(counter * f / 1000) * 1000)} className="flex-1 h-8 rounded-lg bg-white/10 text-xs font-black">−{Math.round((1 - f) * 100)}%</button>)}</div>
            </div>
            {err && <p className="text-sm font-bold text-rose-300">{err}</p>}
            <div className="flex gap-2">
              <button disabled={busy} onClick={() => void send(false)} className="flex-[1.4] h-12 rounded-2xl bg-amber-400 text-zinc-950 font-black disabled:opacity-50">Offer {money(offer)}</button>
              <button disabled={busy} onClick={() => void send(true)} className="flex-1 h-12 rounded-2xl bg-emerald-500 text-zinc-950 font-black text-sm disabled:opacity-50">Take {money(counter)}</button>
            </div>
          </>
        )}
        <button onClick={onClose} className="w-full h-10 rounded-2xl bg-white/10 text-sm font-black">{done ? "Done" : "Walk away (come back later)"}</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the whole walk
export function SoukWalk({ souk, world, demo, onList, onReload, onSell }: {
  souk: Souk; world: SoukWorld; demo?: boolean;
  onList: () => void; onReload: () => void; onSell: () => void;
}) {
  const money = useMoney();
  const { citizen } = useCitizen();
  const { city } = useCurrentCity();
  const theme = THEME[(city in THEME ? city : "dubai") as CityKey];
  const quality = useMemo(() => canvasQuality(), []);
  const lamps = useMemo(() => lampSpots(world.day), [world.day]);
  const live = useRef<Live>({ x: 0, z: 12.4, yaw: Math.PI, moving: false, running: false, t: 0, focus: null, lampsLeft: lamps.map((_, i) => !world.lamps.includes(i)), found: [] });
  const controls = useRef<Controls>({ x: 0, y: 0 });
  const keys = useRef<Set<string>>(new Set());
  const [near, setNear] = useState<number | null>(null);
  const [haggle, setHaggle] = useState<Merchant | null>(null);
  const [buying, setBuying] = useState<Listing | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [mv, setMv] = useState({ moving: false, running: false });
  const [anims, setAnims] = useState<Record<string, "idle" | "talk" | "clap" | "wave" | "angry_walk">>({});
  const [found, setFound] = useState(world.lamps.length);
  const onNear = useRef<(i: number | null) => void>(() => {});
  const onLamp = useRef<(i: number) => void>(() => {});
  useEffect(() => { if (demo) (window as unknown as { __SK: unknown }).__SK = { live }; }, [demo]);
  useEffect(() => { live.current.lampsLeft = lamps.map((_, i) => !world.lamps.includes(i)); }, [lamps, world.lamps]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 3200); return () => clearTimeout(t); }, [note]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current.add(e.key.toLowerCase());
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    window.addEventListener("keydown", down); window.addEventListener("keyup", up);
    const t = setInterval(() => { const s = live.current; setMv((p) => (p.moving === s.moving && p.running === s.running ? p : { moving: s.moving, running: s.running })); }, 120);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); clearInterval(t); };
  }, []);

  // What's on each stall: merchants on theirs, your stall by the entrance, other players' listings on the rest.
  const spots = useMemo<Array<Spot | null>>(() => {
    const out: Spot[] = [];
    world.merchants.forEach((m) => { if (m.item && MERCHANT_STALL[m.id] !== undefined) out.push({ kind: "merchant", m, stall: MERCHANT_STALL[m.id] }); });
    out.push({ kind: "mine", stall: MY_STALL });
    const used = new Set(out.map((o) => (o.kind === "more" ? -1 : o.stall)));
    const free = STALLS.map((_, k) => k).filter((k) => !used.has(k));
    souk.open.filter((l) => !l.mine).slice(0, free.length).forEach((l, i) => out.push({ kind: "listing", l, stall: free[i] }));
    out.push({ kind: "more" });
    return out;
  }, [souk, world]);

  useEffect(() => {
    onNear.current = (i) => setNear(i);
    onLamp.current = async (i) => {
      gameAudio.playCoinSound(); setFound((x) => x + 1);
      if (demo) { setNote({ ok: true, text: `🪔 You found a lamp! +${money(SG.lamps.aed)}` }); return; }
      const { error } = await supabase().rpc("souk_lamp", { p_idx: i });
      if (error) setNote({ ok: false, text: /already/.test(error.message) ? "You already found that one today." : "Couldn't pick it up." });
      else { setNote({ ok: true, text: `🪔 You found a lamp! +${money(SG.lamps.aed)}` }); emitGems(); }
    };
  }, [demo, money]);

  const spot = near !== null ? spots[near] : null;
  const act = useCallback(() => {
    if (!spot) return;
    gameAudio.playClickSound();
    if (spot.kind === "listing") setBuying(spot.l);
    else if (spot.kind === "merchant") { setHaggle(spot.m); live.current.focus = [STALLS[spot.stall].side * 4.05, STALLS[spot.stall].z]; }
    else if (spot.kind === "mine") onSell();
    else onList();
  }, [spot, onList, onSell]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.key === "e" || e.key === "Enter") && !haggle && !buying) act(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [act, haggle, buying]);

  const buy = async (l: Listing) => {
    if (demo) { setBuying(null); setNote({ ok: true, text: `${itemById(l.item)?.name} is yours! (demo)` }); return; }
    const r = await buyListing(l.id);
    setBuying(null);
    if (r.error) setNote({ ok: false, text: r.error }); else { gameAudio.playCoinSound(); setNote({ ok: true, text: `${itemById(l.item)?.name} is yours!` }); onReload(); }
  };
  const label = !spot ? null : spot.kind === "listing" ? `Buy · ${money(spot.l.price)}` : spot.kind === "merchant" ? (spot.m.state === "deal" ? `${SG.merchants.find((x) => x.id === spot.m.id)?.name}: sold ✓` : spot.m.state === "gone" ? "Closed till tomorrow" : `Haggle with ${SG.merchants.find((x) => x.id === spot.m.id)?.name}`) : spot.kind === "mine" ? "Sell your items" : "All stalls & selling";
  const name = SG.names[(city in SG.names ? city : "dubai") as keyof typeof SG.names];

  return (
    <main className="fixed inset-0 z-[60] bg-[#2a1a0e] text-white select-none touch-none">
      <Canvas frameloop="demand" dpr={quality.dpr} shadows camera={{ position: [0, 4.6, 18], fov: 58, near: 0.1, far: 80 }} gl={{ powerPreference: quality.powerPreference, antialias: quality.antialias }}><AdaptiveFrames idle={60} />
        <Scene live={live} controls={controls} keys={keys} spots={spots} theme={theme} lamps={lamps} look={citizen?.look ?? { gender: "woman" }}
          moving={mv.moving} running={mv.running} anims={anims} onNear={onNear} onLamp={onLamp} />
      </Canvas>
      <header className="absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 flex items-center gap-2">
        <button onClick={onList} className="h-10 px-3 rounded-full bg-black/55 text-xs font-black">☰ List</button>
        <div className="flex-1 rounded-2xl bg-black/50 px-3 py-1.5">
          <p className="text-sm font-black leading-tight">🕌 {name}</p>
          <p className="text-[11px] font-bold text-white/70">{souk.open.filter((l) => !l.mine).length} player stalls · 3 merchants · 🪔 {found}/{SG.lamps.count} lamps today</p>
        </div>
      </header>
      {note && <p role="status" className={`absolute z-[90] top-20 inset-x-6 rounded-2xl px-4 py-2 text-sm font-black text-center ${note.ok ? "bg-emerald-500 text-zinc-950" : "bg-rose-500 text-white"}`}>{note.text}</p>}
      {!haggle && !buying && (
        <>
          <div className="absolute z-[80] left-3 bottom-[max(1rem,env(safe-area-inset-bottom))]"><MoveStick controls={controls} /></div>
          {label && <button onClick={act} className="absolute z-[80] right-3 bottom-[max(2.2rem,calc(env(safe-area-inset-bottom)+1.2rem))] max-w-[48vw] min-h-14 px-4 rounded-2xl bg-amber-400 text-zinc-950 font-black text-sm shadow-xl animate-pulse">{label}</button>}
        </>
      )}
      {haggle && (
        <HaggleSheet m={haggle} demo={!!demo} setAnim={(a) => setAnims((x) => ({ ...x, [haggle.id]: a }))}
          onDone={() => { if (!demo) onReload(); }}
          onClose={() => { live.current.focus = null; setAnims((x) => ({ ...x, [haggle.id]: "talk" })); setHaggle(null); }} />
      )}
      {buying && (() => {
        const it = itemById(buying.item);
        return (
          <div className="absolute inset-x-0 bottom-0 z-[100] flex justify-center">
            <div className="w-full sm:max-w-md rounded-t-[2rem] bg-stone-950 border-t border-amber-500/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3">
              <p className="text-[10px] font-black uppercase tracking-widest text-white/50">@{buying.seller}&apos;s stall</p>
              <p className="text-lg font-black">{it?.name ?? buying.item}{buying.serial ? ` #${buying.serial}` : ""}</p>
              {it && <p className="text-xs" style={{ color: RARITY[it.rarity].color, filter: "brightness(1.5)" }}>{RARITY[it.rarity].label}{it.gems ? ` · in the Store ${money(it.gems)}` : ""}</p>}
              <p className="text-xs text-white/60">Players set their own prices. The seller gets it less the Souk&apos;s fee.</p>
              <div className="flex gap-2">
                <button onClick={() => void buy(buying)} className="flex-[1.4] h-12 rounded-2xl bg-amber-400 text-zinc-950 font-black">Buy for {money(buying.price)}</button>
                <button onClick={() => setBuying(null)} className="flex-1 h-12 rounded-2xl bg-white/10 font-black">Not now</button>
              </div>
            </div>
          </div>
        );
      })()}
    </main>
  );
}
