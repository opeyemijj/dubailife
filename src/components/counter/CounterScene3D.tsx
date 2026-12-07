"use client";

// The 3D half of the counter kitchen (CounterBoard): the restaurant across the counter, with the customers as real 3D
// people who walk in to their place, wait facing you, and walk out happy or cross; you stand at the till on the left.
// It's drawn behind the board's top band and lines up with it exactly (an orthographic camera: one metre is the same
// width everywhere), so the order bubbles and drop targets (plain HTML on top) sit over the right person. Taps and
// drags go to the board, never to the scene.

import { Suspense, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CitizenAvatar } from "@/components/avatar/CitizenAvatar";
import { ROSTER, type AvatarLookProps } from "@/components/avatar/roster";
import { AdaptiveFrames } from "@/components/three/AdaptiveFrames";
import { canvasQuality } from "@/lib/device";
import type { Customer } from "./engine";

export interface SceneTheme { wall: string; stripe: string; counter: string; top: string; accent: string; sign: string; tagline: string }
/** Pixels across the band, and where its people stand: the till on the left, then the customers' seats. */
export const TILL_PX = 96;
const PX_PER_M = 140;
const lookOf = (i: number): AvatarLookProps => { const r = ROSTER[(i * 7 + 3) % ROSTER.length]; return { gender: r.gender, preset: r.id }; };

/** Where a seat's customer stands (metres across, 0 in the middle), for a band `w` pixels wide. */
export const seatX = (seat: number, seats: number, w: number) => (TILL_PX + ((seat + 0.5) * (w - TILL_PX)) / seats - w / 2) / PX_PER_M;

/** One customer: walks in from the side to their place, waits facing you, walks out when served (or fed up). */
function Walker({ c, seats, w }: { c: Customer; seats: number; w: number }) {
  const g = useRef<THREE.Group>(null);
  const edge = w / 2 / PX_PER_M + 1;
  const x = useRef(edge);
  const [moving, setMoving] = useState(true);
  const target = c.state === "wait" ? seatX(c.seat, seats, w) : edge + 0.5;
  useFrame((_, dt) => {
    const d = target - x.current, step = Math.min(Math.abs(d), 3.2 * Math.min(dt, 0.05));
    x.current += Math.sign(d) * step;
    const walking = Math.abs(target - x.current) > 0.05;
    if (walking !== moving) setMoving(walking);
    if (!g.current) return;
    g.current.position.x = x.current;
    // Facing you while waiting; turned to walk in or out.
    const want = walking ? (d > 0 ? Math.PI / 2 : -Math.PI / 2) : 0;
    g.current.rotation.y += (want - g.current.rotation.y) * Math.min(1, dt * 10);
  });
  return (
    <group ref={g} position={[edge, 0, 0]}>
      <Suspense fallback={null}><CitizenAvatar look={lookOf(c.id)} animation={moving ? "walk" : "idle"} pace={moving ? 3.2 : undefined} /></Suspense>
    </group>
  );
}

function People({ customers, seats, w, me }: { customers: Customer[]; seats: number; w: number; me: AvatarLookProps }) {
  return (
    <>
      {customers.map((c) => <Walker key={c.id} c={c} seats={seats} w={w} />)}
      {/* You, at the till */}
      <group position={[(TILL_PX / 2 - w / 2) / PX_PER_M, 0, -0.2]} rotation={[0, 0.25, 0]}>
        <Suspense fallback={null}><CitizenAvatar look={me} animation="idle" /></Suspense>
      </group>
    </>
  );
}

function Room({ theme, w }: { theme: SceneTheme; w: number }) {
  const width = w / PX_PER_M + 2;
  return (
    <group>
      <mesh position={[0, 1.6, -1.6]}><planeGeometry args={[width, 4]} /><meshStandardMaterial color={theme.wall} /></mesh>
      <mesh position={[0, 1.95, -1.58]}><planeGeometry args={[width, 0.08]} /><meshStandardMaterial color={theme.stripe} /></mesh>
      <mesh position={[0, 0.7, -1.58]}><planeGeometry args={[width, 0.3]} /><meshStandardMaterial color={theme.stripe} /></mesh>
      {/* Menu boards on the wall, between the customers */}
      {[-1.9, 0.75, 3.4].map((x) => <mesh key={x} position={[x, 1.72, -1.56]}><planeGeometry args={[0.7, 0.36]} /><meshStandardMaterial color="#111827" emissive="#1f2937" emissiveIntensity={0.5} /></mesh>)}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -0.5]}><planeGeometry args={[width, 3]} /><meshStandardMaterial color="#e7e5e4" /></mesh>
      {/* The counter in front of them */}
      <mesh position={[0, 0.5, 0.75]}><boxGeometry args={[width, 1, 0.5]} /><meshStandardMaterial color={theme.counter} /></mesh>
      <mesh position={[0, 1.02, 0.7]}><boxGeometry args={[width, 0.05, 0.62]} /><meshStandardMaterial color={theme.top} roughness={0.3} /></mesh>
    </group>
  );
}

export function CounterScene3D({ theme, customers, seats, w, h, me }: {
  theme: SceneTheme; customers: Customer[]; seats: number;
  /** The band's size in board pixels. */
  w: number; h: number; me: AvatarLookProps;
}) {
  const quality = useMemo(() => canvasQuality(), []);
  // One metre = PX_PER_M pixels; the band shows people from the waist up over the counter.
  return (
    <Canvas orthographic resize={{ offsetSize: true }} frameloop="demand" dpr={quality.dpr} gl={{ powerPreference: quality.powerPreference, antialias: quality.antialias }}
      camera={{ position: [0, 1.62, 8], zoom: PX_PER_M, near: 0.1, far: 50 }}
      onCreated={({ camera }) => { camera.lookAt(0, 1.47, 0); }}
      style={{ width: w, height: h, pointerEvents: "none" }}>
      <AdaptiveFrames idle={30} />
      <color attach="background" args={[theme.wall]} />
      <ambientLight intensity={0.8} />
      <directionalLight position={[3, 6, 6]} intensity={1.2} />
      <Room theme={theme} w={w} />
      <People customers={customers} seats={seats} w={w} me={me} />
    </Canvas>
  );
}
