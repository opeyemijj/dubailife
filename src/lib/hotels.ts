"use client";

// Hotel stays (src/data/hotels/suites.json; the database: *_hotels.sql): book a luxury suite at any hotel on the map,
// check in, and stay in it (src/app/hotel/[stayId]) for the nights you paid for.

import { supabase } from "@/lib/supabase/client";
import { PLACES, placesWithPrefix } from "@/lib/city/places";
import { CITIES, type CityId } from "@/lib/city/cities";
import RAW_HOTELS from "@/data/hotels/suites.json";
import { priced } from "@/lib/prices";
// Nights and room service at today's prices (lib/prices; the server's book_hotel and hotel_room_service apply price_x()).
const HOTELS = priced(RAW_HOTELS, ["perNight", "price"]);

export { HOTELS };
export type Suite = (typeof HOTELS.suites)[number];
export type RoomServiceItem = (typeof HOTELS.roomService)[number];
export type SuiteActivity = (typeof HOTELS.activities)[number];

export interface Stay {
  id: number; place_id: string; hotel_name: string; suite: string; nights: number; per_night: number; total: number;
  status: "booked" | "checked_in" | "checked_out"; room: string; created_at: string; checked_in_at: string | null; check_out_by: string;
}

/** Every hotel on the map. */
export const ALL_HOTELS = PLACES.filter((p) => p.kind === "hotel").sort((a, b) => a.name.localeCompare(b.name));
/** A city's hotels: Dubai's (ALL_HOTELS), or another city's (its places, lib/city/cities). */
export const hotelsIn = (city: CityId) => city === "dubai" ? ALL_HOTELS
  : placesWithPrefix(CITIES[city].prefix).filter((p) => p.kind === "hotel").sort((a, b) => a.name.localeCompare(b.name));
export const suiteOf = (id: string) => HOTELS.suites.find((s) => s.id === id);
/** The rooms that can be booked: the Standard room only once its migration has run (lib/serverReady). */
export const bookableSuites = (standardReady: boolean) => HOTELS.suites.filter((s) => standardReady || s.id !== "standard");
/** The Standard room (a visitor's room) vs the luxury suites. */
export const isStandard = (suite: string) => suite === "standard";
/** What you can do in the room: a suite has everything; the Standard room has its own few (suites.json). */
export const activitiesOf = (suite: string) => {
  const own = (suiteOf(suite) as { activities?: string[] } | undefined)?.activities;
  return own ? HOTELS.activities.filter((a) => own.includes(a.id)) : HOTELS.activities;
};

const ERR: Record<string, string> = {
  not_in_city: "This hotel is in another city. Fly there first to book or check in.",
  insufficient_funds: "You don't have enough for that. Pick fewer nights or a different suite.",
  already_staying: "You're already staying in a hotel. Check out first.",
  stay_over: "This stay has ended.",
  not_staying: "You need to be checked in for room service.",
};
const friendly = (m: string) => ERR[Object.keys(ERR).find((k) => m.includes(k)) ?? ""] ?? "Something went wrong. Try again.";
async function call<T>(fn: string, args: Record<string, unknown>): Promise<{ data?: T; error?: string }> {
  const { data, error } = await supabase().rpc(fn, args);
  return error ? { error: friendly(error.message) } : { data: data as T };
}

export const bookHotel = (placeId: string, hotel: string, suite: string, nights: number) =>
  call<number>("book_hotel", { p_place: placeId, p_hotel: hotel, p_suite: suite, p_nights: nights });
export const checkIn = (stay: number) => call<null>("hotel_check_in", { p_stay: stay });
export const checkOut = (stay: number) => call<null>("hotel_check_out", { p_stay: stay });
export const roomService = (stay: number, item: string) => call<number>("hotel_room_service", { p_stay: stay, p_item: item });
export const myStay = () => call<Stay | null>("my_hotel_stay", {});
export const stayById = (id: number) => call<Stay | null>("hotel_stay", { p_stay: id });

/** "2 nights left", "5 hours left". */
export function timeLeft(stay: Stay, now = Date.now()) {
  const ms = Date.parse(stay.check_out_by) - now;
  if (ms <= 0) return "Check-out time";
  const h = Math.floor(ms / 3_600_000);
  return h >= 24 ? `${Math.ceil(h / 24)} night${Math.ceil(h / 24) === 1 ? "" : "s"} left` : `${Math.max(1, h)} hour${h === 1 ? "" : "s"} left`;
}
