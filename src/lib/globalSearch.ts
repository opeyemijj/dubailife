// The phone's search: features (src/lib/features.ts), places in every city, and players by username.
import { PLACES, placesWithPrefix } from "@/lib/city/places";
import "@/lib/city/cities";
import { supabase } from "@/lib/supabase/client";
import type { Place } from "@/lib/city/types";

const CITY_OF = (id: string) => (id.startsWith("ad-") ? "Abu Dhabi" : id.startsWith("dq-") ? "Doha" : "Dubai");

/** Places whose name has what you typed (2 letters or more): the best few, names starting with it first. */
export function searchPlaces(q: string, max = 8): Array<{ place: Place; city: string }> {
  const t = q.trim().toLowerCase();
  if (t.length < 2) return [];
  const all = [...PLACES, ...placesWithPrefix("ad-"), ...placesWithPrefix("dq-")];
  const hits = all.filter((p) => p.name.toLowerCase().includes(t));
  hits.sort((a, b) => Number(!a.name.toLowerCase().startsWith(t)) - Number(!b.name.toLowerCase().startsWith(t)) || a.name.length - b.name.length);
  return hits.slice(0, max).map((place) => ({ place, city: CITY_OF(place.id) }));
}
export const placeHref = (p: Place) => p.route ?? `/place/${p.id}`;

/** Players whose username starts with what you typed (an @ is fine). */
export async function searchPlayers(q: string, max = 5): Promise<string[]> {
  const t = q.trim().replace(/^@/, "").replace(/[%_\\]/g, "");
  if (t.length < 2) return [];
  const { data } = await supabase().from("profiles").select("username").ilike("username", `${t}%`).not("username", "is", null).limit(max);
  return ((data ?? []) as Array<{ username: string }>).map((r) => r.username);
}
