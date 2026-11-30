"use client";

// Where a player is right now (Dubai, Abu Dhabi or Doha), on their profile. The server's word: where their last flight
// landed, Dubai if they've never flown.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { CITIES, type CityId } from "@/lib/city/cities";

export function ProfileCity({ id, online }: { id: string; online?: boolean }) {
  const [city, setCity] = useState<CityId | null>(null);
  useEffect(() => {
    let live = true;
    void supabase().rpc("profile_city", { p_user: id }).then(({ data }) => { if (live && typeof data === "string" && data in CITIES) setCity(data as CityId); });
    return () => { live = false; };
  }, [id]);
  if (!city) return null;
  const c = CITIES[city];
  return <span className="rounded-full bg-white/10 text-white px-2.5 py-1 text-xs font-black">📍 {online ? "In" : "Last in"} {c.name} {c.icon}</span>;
}
