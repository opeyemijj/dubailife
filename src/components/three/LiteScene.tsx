"use client";

// Low graphics (lib/quality "saver"), for every scene at once (AdaptiveFrames mounts it in each Canvas):
//  - Matte surfaces: every realistic (MeshStandard/MeshPhysical) material is drawn with a MeshLambertMaterial copy,
//    which lights each pixel far more cheaply (no reflections, roughness or metal). Colour, textures, glow and
//    see-through are kept; when a scene changes the original (a fade, a glow, a new colour) the copy follows.
//  - Two real lamps at most: point and spot lights past the two brightest are switched off (sun, sky and ambient
//    light stay), so each pixel adds up fewer lights.
//  - No decorative sparkles or stars (drei's Sparkles and Stars: points drawn with a shader). Fireworks, steam and
//    the like (plain points) stay.
// The scene is looked over when it opens and every 1.5 seconds after (new things appear); leaving Low puts the
// originals back.

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { useTier } from "@/lib/quality";

type Real = THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
interface Pair { from: Real; to: THREE.MeshLambertMaterial; o: number; e: number; t: boolean; v: boolean; map: THREE.Texture | null; c: number; ec: number }

const pairs = new WeakMap<THREE.Material, Pair>();
const isReal = (m: THREE.Material): m is Real => (m as Real).isMeshStandardMaterial === true;
const ORIG = "__liteOrig", OFF = "__liteOff";

function lambertFor(m: Real): Pair {
  const had = pairs.get(m);
  if (had) return had;
  const glass = (m as THREE.MeshPhysicalMaterial).transmission > 0;
  const to = new THREE.MeshLambertMaterial({
    color: m.color, map: m.map, emissive: m.emissive, emissiveMap: m.emissiveMap, emissiveIntensity: m.emissiveIntensity,
    alphaMap: m.alphaMap, alphaTest: m.alphaTest, aoMap: m.aoMap, aoMapIntensity: m.aoMapIntensity, lightMap: m.lightMap,
    opacity: glass ? Math.min(m.opacity, 0.35) : m.opacity, transparent: m.transparent || glass,
    side: m.side, vertexColors: m.vertexColors, depthWrite: m.depthWrite, depthTest: m.depthTest, fog: m.fog,
    toneMapped: m.toneMapped, blending: m.blending, wireframe: m.wireframe, flatShading: m.flatShading,
    polygonOffset: m.polygonOffset, polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits,
    colorWrite: m.colorWrite, visible: m.visible,
  });
  to.name = m.name;
  to.userData = m.userData;
  const p: Pair = { from: m, to, o: m.opacity, e: m.emissiveIntensity, t: m.transparent, v: m.visible, map: m.map, c: m.color.getHex(), ec: m.emissive.getHex() };
  pairs.set(m, p);
  return p;
}

/** The scene changed the original since last time: copy what changed (and only that, so a wall fade on the copy stays). */
function follow(p: Pair) {
  const { from: m, to } = p;
  if (m.opacity !== p.o) { p.o = m.opacity; to.opacity = m.opacity; }
  if (m.emissiveIntensity !== p.e) { p.e = m.emissiveIntensity; to.emissiveIntensity = m.emissiveIntensity; }
  if (m.transparent !== p.t) { p.t = m.transparent; to.transparent = m.transparent; to.needsUpdate = true; }
  if (m.visible !== p.v) { p.v = m.visible; to.visible = m.visible; }
  if (m.map !== p.map) { p.map = m.map; to.map = m.map; to.needsUpdate = true; }
  const c = m.color.getHex(), ec = m.emissive.getHex();
  if (c !== p.c) { p.c = c; to.color.copy(m.color); }
  if (ec !== p.ec) { p.ec = ec; to.emissive.copy(m.emissive); }
}

const swap = (m: THREE.Material, used: Set<Pair>): THREE.Material => {
  if (!isReal(m)) return m;
  const p = lambertFor(m);
  used.add(p);
  return p.to;
};

export function LiteScene() {
  const tier = useTier();
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const used = useRef(new Set<Pair>());
  const on = tier === "saver";

  useEffect(() => {
    if (!on) return;
    const scan = () => {
      const lamps: THREE.Light[] = [];
      let changed = false;
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.material) {
          const mat = mesh.material;
          const next = Array.isArray(mat) ? mat.map((m) => swap(m, used.current)) : swap(mat, used.current);
          const differs = Array.isArray(mat) ? (next as THREE.Material[]).some((m, i) => m !== mat[i]) : next !== mat;
          if (differs) {
            // The original stays with the mesh, to put back when Low is turned off.
            mesh.userData[ORIG] = mat;
            mesh.material = next;
            changed = true;
          }
        }
        const l = o as THREE.PointLight | THREE.SpotLight;
        if ((l as THREE.PointLight).isPointLight || (l as THREE.SpotLight).isSpotLight) lamps.push(l);
        const pts = o as THREE.Points;
        if (pts.isPoints && (pts.material as THREE.Material)?.type === "ShaderMaterial" && pts.visible) { pts.visible = false; pts.userData[OFF] = true; changed = true; }
      });
      // The two brightest lamps stay on (the light count, and so the shaders, stay the same as they swap).
      lamps.sort((a, b) => b.intensity - a.intensity);
      lamps.forEach((l, i) => {
        const keep = i < 2;
        if (!keep && l.visible) { l.visible = false; l.userData[OFF] = true; changed = true; }
        if (keep && l.userData[OFF]) { l.visible = true; delete l.userData[OFF]; changed = true; }
      });
      if (changed) invalidate();
    };
    scan();
    const t = setInterval(scan, 1500);
    const usedNow = used.current;
    return () => {
      clearInterval(t);
      // Back to the originals.
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.userData[ORIG]) { mesh.material = mesh.userData[ORIG]; delete mesh.userData[ORIG]; }
        if (o.userData[OFF]) { o.visible = true; delete o.userData[OFF]; }
      });
      usedNow.clear();
      invalidate();
    };
  }, [on, scene, invalidate]);

  useFrame(() => {
    if (!on) return;
    for (const p of used.current) follow(p);
  });
  return null;
}
