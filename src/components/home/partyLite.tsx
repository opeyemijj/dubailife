"use client";

// A house party runs lighter (measured on a villa: 13 point lights and ~690 meshes with eight guests): the home's own
// lamps put their lights out (the party's lighting takes over, and every extra light is shaded on every pixel), and
// the pieces in the way of a dance floor are put away. Provided inside the room's Canvas by ApartmentRoom.

import { createContext, useContext } from "react";
import type { ThreeElements } from "@react-three/fiber";
import { CELL, floorCenter, getCatalogItem, rotatedSize, type CatalogItem, type OwnedFurniture, type RoomZone } from "@/lib/furniture";
import type { Rect, Seg } from "./homeNav";
import type * as THREE from "three";
import { PooledLamp, usePooledLamp } from "./sceneLite";

/** A party is on in this room. */
export const PartyOn = createContext(false);

/** A lamp's light: off while a party is on (the lamp itself still glows). In a room with a light pool (homes: see
    sceneLite), one of a few shared lights comes to it when it's among the nearest lamps. */
export function RoomLight(props: ThreeElements["pointLight"]) {
  const party = useContext(PartyOn);
  const pool = usePooledLamp();
  if (party) return null;
  if (pool) return <PooledLamp pool={pool} position={props.position as THREE.Vector3Tuple} intensity={props.intensity} distance={props.distance} color={props.color as THREE.ColorRepresentation} />;
  return <pointLight {...props} />;
}

/** Put away for a party, to clear a dance floor: the TV, coffee tables, rugs and the aquarium. Never a seat. */
export function clearedForParty(item: Pick<CatalogItem, "id" | "kind" | "visual" | "model">): boolean {
  const what = `${item.id} ${item.visual ?? ""} ${item.model ?? ""}`.toLowerCase();
  return item.kind === "rug" || /(^|[^a-z])tv([^a-z]|$)|\btv\.glb|media-wall|coffee-table|aquarium/.test(what);
}

/** Kitchens and bathrooms stay as they are at a party (rooms, built-ins and shop pieces by these names). */
const WET = /kitchen|bath|wc|toilet|shower|vanity|laundry|sink/;
/** How close to a wall a piece must stand to stay (metres). */
const NEAR_WALL = 0.6;

/** The distance from a rectangle to a wall segment (axis-aligned or not, measured at its ends and middle). */
function rectToSeg(r: Rect, s: Seg) {
  let best = Infinity;
  for (let t = 0; t <= 1; t += 0.125) {
    const x = s.a[0] + (s.b[0] - s.a[0]) * t, z = s.a[1] + (s.b[1] - s.a[1]) * t;
    const dx = Math.max(r.minX - x, 0, x - r.maxX), dz = Math.max(r.minZ - z, 0, z - r.maxZ);
    best = Math.min(best, Math.hypot(dx, dz));
  }
  return best;
}

/** A house party opens the floor: everything is put away except what stands against a wall (outer or between
 *  rooms), what hangs on a wall or the ceiling, the kitchen and the bathrooms, and the stairs and lift. Room to move
 *  and dance, and far less to draw on every guest's phone. */
export function partyFloor(furniture: OwnedFurniture[], ctx: { half: number; floor: (level: number) => { walls: Seg[]; rooms?: RoomZone[] } }): OwnedFurniture[] {
  const outer: Seg[] = [
    { a: [-ctx.half, -ctx.half], b: [ctx.half, -ctx.half] }, { a: [ctx.half, -ctx.half], b: [ctx.half, ctx.half] },
    { a: [ctx.half, ctx.half], b: [-ctx.half, ctx.half] }, { a: [-ctx.half, ctx.half], b: [-ctx.half, -ctx.half] },
  ];
  const floors = new Map<number, { walls: Seg[]; wet: Rect[] }>();
  const floorOf = (n: number) => {
    let v = floors.get(n);
    if (!v) {
      const fl = ctx.floor(n);
      v = { walls: [...outer, ...fl.walls], wet: (fl.rooms ?? []).filter((r) => WET.test(r.id)).map((r) => r.bounds) };
      floors.set(n, v);
    }
    return v;
  };
  return furniture.filter((f) => {
    const item = getCatalogItem(f.itemId);
    if (!item || !f.placement) return true;
    if (f.placement.kind === "wall" || item.kind === "wall" || item.kind === "ceiling") return true;
    if (item.fixed || item.interaction === "lift" || item.interaction === "stairs" || /stair|lift/.test(item.id)) return true;
    if (item.category === "kitchen" || item.category === "bath" || WET.test(item.id)) return true;
    // Rugs and bookshelves go even from the walls (owner's call).
    if (item.kind === "rug" || /book/.test(`${item.id} ${item.visual ?? ""} ${item.model ?? ""}`.toLowerCase())) return false;
    const [w, d] = rotatedSize(item.size, f.placement.rot);
    const c = floorCenter(item.size, f.placement);
    const r: Rect = { minX: c.x - (w * CELL) / 2, maxX: c.x + (w * CELL) / 2, minZ: c.z - (d * CELL) / 2, maxZ: c.z + (d * CELL) / 2 };
    const { walls, wet } = floorOf(f.placement.level ?? 0);
    if (wet.some((b) => c.x >= b.minX && c.x <= b.maxX && c.z >= b.minZ && c.z <= b.maxZ)) return true;
    return walls.some((s) => rectToSeg(r, s) <= NEAR_WALL);
  });
}
