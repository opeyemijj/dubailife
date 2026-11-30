// Everyone standing in the scene you're in (you, other players, Locals, staff, housemates, guests), so nobody walks
// through anybody. Each person's frame loop puts their body here (putBody) and takes it out when they leave (dropBody).
// You can't step into anyone: stepClear sidesteps round them, or stops. People who walk (other players gliding to
// where their phone says they are, Locals, staff) are nudged out of anyone they'd overlap (separate). One scene is on
// screen at a time, so the bodies are simply kept here; ids are unique per person.

export const PERSON_R = 0.27;

interface Body { x: number; z: number; r: number }
const bodies = new Map<string, Body>();

export function putBody(id: string, x: number, z: number, r = PERSON_R) {
  const b = bodies.get(id);
  if (b) { b.x = x; b.z = z; b.r = r; } else bodies.set(id, { x, z, r });
}
export function dropBody(id: string) { bodies.delete(id); }

/** Someone you'd be standing in at (x, z), other than yourself. */
export function personAt(x: number, z: number, r = PERSON_R, self?: string): Body | null {
  let hit: Body | null = null, best = Infinity;
  for (const [id, b] of bodies) {
    if (id === self) continue;
    const d = Math.hypot(x - b.x, z - b.z), gap = d - (b.r + r);
    if (gap < 0 && gap < best) { best = gap; hit = b; }
  }
  return hit;
}

/**
 * One step from (x, z) toward (nx, nz) that doesn't go into anyone. Clear: the step. Someone in the way: round them,
 * along their edge on the side you're heading. No way past: where you are. `ok` is the scene's own test (walls,
 * furniture); a step it refuses is left to the scene (it slides you along the wall as before).
 */
export function stepClear(self: string, x: number, z: number, nx: number, nz: number, ok: (x: number, z: number) => boolean = () => true, r = PERSON_R): [number, number] {
  // A long step (a slow frame on a slow phone): in short pieces, so nobody is jumped over.
  const total = Math.hypot(nx - x, nz - z);
  if (total > 0.1) {
    const n = Math.ceil(total / 0.1), sx = (nx - x) / n, sz = (nz - z) / n;
    let px = x, pz = z;
    for (let i = 0; i < n; i++) {
      const [qx, qz] = stepClear(self, px, pz, px + sx, pz + sz, ok, r);
      if (qx === px && qz === pz) break;
      px = qx; pz = qz;
    }
    return [px, pz];
  }
  const b = personAt(nx, nz, r, self);
  if (!b) return [nx, nz];
  // Already overlapping (they walked into you): let you step away from them, never further in.
  const was = Math.hypot(x - b.x, z - b.z), will = Math.hypot(nx - b.x, nz - b.z);
  if (was < b.r + r && will > was) return [nx, nz];
  const mx = nx - x, mz = nz - z, len = Math.hypot(mx, mz);
  if (len < 1e-6) return [x, z];
  const ox = x - b.x, oz = z - b.z, od = Math.hypot(ox, oz) || 1e-3;
  let tx = -oz / od, tz = ox / od;
  if (tx * mx + tz * mz < 0) { tx = -tx; tz = -tz; }
  // Round their edge: the sideways step, then out to just clear of them.
  let cx = x + tx * len, cz = z + tz * len;
  const dx = cx - b.x, dz = cz - b.z, dd = Math.hypot(dx, dz) || 1e-3, need = b.r + r + 0.01;
  if (dd < need) { cx = b.x + (dx / dd) * need; cz = b.z + (dz / dd) * need; }
  if (!personAt(cx, cz, r, self) && ok(cx, cz)) return [cx, cz];
  return [x, z];
}

/** Someone walking about, moved out of anyone they'd overlap (so they pass round people, not through them). */
export function separate(self: string, x: number, z: number, r = PERSON_R): [number, number] {
  let px = x, pz = z;
  for (const [id, b] of bodies) {
    if (id === self) continue;
    const dx = px - b.x, dz = pz - b.z, d = Math.hypot(dx, dz), need = b.r + r;
    if (d >= need) continue;
    if (d < 1e-4) { px += need; continue; }
    px = b.x + (dx / d) * need; pz = b.z + (dz / d) * need;
  }
  return [px, pz];
}

/** Development checks only: where everyone is right now. */
export const crowdSnapshot = () => [...bodies].map(([id, b]) => ({ id, ...b }));
