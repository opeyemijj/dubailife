"use client";

// Renting and buying cars (src/data/cars/cars.json, enforced in *_cars.sql). Both need the driving
// license the Driving Academy issues when you pass.

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { refreshCitizen } from "@/lib/citizenStore";
import RAW_CARS from "@/data/cars/cars.json";
import { cost, costExact } from "@/lib/prices";
// Buying, renting and fuel at today's prices (lib/prices: the cities are expensive; the server's buy_car, rent_car and
// refuel apply the same price_x()). Fines, bail and race prizes are worked out on the server from the base car value.
const CARS = {
  ...RAW_CARS,
  cars: RAW_CARS.cars.map((c) => ({ ...c, price: cost(c.price), day: cost(c.day) })),
  fuel: { ...RAW_CARS.fuel, petrolPerLitre: costExact(RAW_CARS.fuel.petrolPerLitre), chargePerKwh: costExact(RAW_CARS.fuel.chargePerKwh) },
};

export { CARS };
export type Car = (typeof CARS.cars)[number] & { suv?: boolean; low?: boolean; electric?: boolean };
export type Shop = { id: string; name: string; icon: string; color: string; blurb: string; rent: boolean; cars: Car[] };
export interface Garage {
  licence: { number: string; issuedAt: string } | null;
  /** Accidents on your current licence (the third revokes it), and when it was revoked if it was. */
  accidents?: number;
  revokedAt?: string | null;
  owned: Array<{
    id: number;
    car: string;
    dealer: string;
    plate: string;
    price: number;
    /** Its paint (hex), or null for the factory colour. */
    color?: string | null;
    registeredUntil: string;
    insuredUntil: string;
    boughtAt: string;
    fuel: number;
    impoundedUntil: string | null;
    isStolen?: boolean;
    stolenAt?: string | null;
    reportedStolenAt?: string | null;
    recoveredAt?: string | null;
    stolenBy?: string | null;
    stolenByUsername?: string | null;
  }>;
  stolen?: Array<{
    id: number;
    car: string;
    dealer: string;
    plate: string;
    price: number;
    color?: string | null;
    fuel: number;
    ownerId: string;
    ownerUsername: string;
    isStolen: boolean;
    isReportedStolen: boolean;
    stolenAt?: string | null;
  }>;
  rental: { id: number; car: string; company: string; days: number; endsAt: string; deposit: number; fuel: number } | null;
}

export const carOf = (id: string) => CARS.cars.find((c) => c.id === id) as Car | undefined;

// ---------------------------------------------------------------- paint

export interface Paint { id: string; name: string; hex: string }
/** The colours on offer (cars.json → paints; the server only accepts these). */
export const PAINTS = CARS.paints.colors as Paint[];
export const RESPRAY_COST = CARS.paints.respray;
export const paintName = (hex: string | null | undefined) => PAINTS.find((p) => p.hex.toLowerCase() === hex?.toLowerCase())?.name ?? "Factory colour";
/** A car in its owner's paint (no paint chosen: as it came from the factory). */
export const painted = (car: Car, color?: string | null): Car => (color ? { ...car, color } : car);
/** One of your cars (or a parked or racing one) by its model and paint. */
export const paintedCar = (id: string, color?: string | null) => { const c = carOf(id); return c ? painted(c, color) : undefined; };
/** Respray one of your cars (RESPRAY_COST); null puts it back to the factory colour. */
export const setCarColor = (carId: number, color: string | null) => call<{ id: number; color: string | null; cost: number }>("set_car_color", { p_car: carId, p_color: color });

// ---------------------------------------------------------------- the tuning garage (src/app/garage)

export interface CarTuning { id: number; engine: number; turbo: number; tyres: number }
/** The tuning stages on each of my cars. */
export const myCarTuning = () => call<CarTuning[]>("my_car_tuning");
/** Fit the next stage of a part (engine, turbo or tyres) to one of my cars. */
export const tuneCar = (carId: number, part: "engine" | "turbo" | "tyres") => call<{ id: number; part: string; stage: number; cost: number }>("tune_car", { p_car: carId, p_part: part });

export function shopOf(id: string): Shop | null {
  const r = CARS.rentals.find((x) => x.id === id);
  if (r) return { ...r, rent: true, cars: r.fleet.map(carOf).filter((c): c is Car => !!c) };
  const d = CARS.dealers.find((x) => x.id === id);
  if (d) return { ...d, rent: false, cars: d.stock.map(carOf).filter((c): c is Car => !!c) };
  return null;
}
export const rentCost = (car: Car, days: number) => Math.round(car.day * days * (days === 7 ? 1 - CARS.weekDiscount : days === 30 ? 1 - CARS.monthDiscount : 1));
export const insuranceFor = (car: Car) => Math.max(CARS.minInsurance, Math.floor((car.price * CARS.insurancePercent) / 100));
export const buyTotal = (car: Car) => car.price + insuranceFor(car) + CARS.registration;

const ERRORS: Record<string, string> = {
  needs_licence: "You need a driving license. Pass your test at the Driving Academy first.",
  unknown_color: "That colour isn't available. Pick one from the paint chart.",
  same_color: "Your car is already that colour.",
  car_impounded: "It's in the police impound. Release it first.",
  keep_one_car: "You need at least two cars to sell one: you always keep one.",
  car_in_race: "It's entered in a race that hasn't finished. Sell it after the race.",
  car_stolen: "It's been stolen. Get it back first.",
  not_your_car: "That isn't your car.",
  max_stage: "That's already the top stage.",
  unknown_part: "That part isn't fitted here.",
  already_renting: "You already have a rental. Return it first.",
  insufficient_funds: "You don't have enough AED for that.",
  not_offered: "That car isn't available here.",
  no_rental: "You don't have a rental to return.",
  already_charged: "You already have a case open with Dubai Police.",
  in_custody: "You're in police custody. Get released first (bail, a lawyer, or wait out the time).",
  no_car: "That car isn't yours to drive any more.",
  impounded: "That car is in the police impound.",
  not_impounded: "That car isn't impounded.",
  bad_hours: "Choose 1, 2 or 4 hours.",
};
const friendly = (m: string) => ERRORS[Object.keys(ERRORS).find((k) => m.includes(k)) ?? ""] ?? "Something went wrong. Try again.";
async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<{ data?: T; error?: string }> {
  const { data, error } = await supabase().rpc(fn, args);
  if (!error) void refreshCitizen();
  return error ? { error: friendly(error.message) } : { data: data as T };
}

export function useGarage(me: string | null | undefined) {
  const [garage, setGarage] = useState<Garage | null>(null);
  const reload = useCallback(async () => {
    const { data } = await supabase().rpc("my_garage");
    if (data) setGarage(data as Garage);
  }, []);
  useEffect(() => { if (me) { const t = setTimeout(() => void reload(), 0); return () => clearTimeout(t); } }, [me, reload]);
  return { garage, reload };
}

export const rentCar = (company: string, car: string, days: number) => call<number>("rent_car", { p_company: company, p_car: car, p_days: days });
export const returnCar = () => call<{ caught: boolean; caseId?: number }>("return_car");
/** Renting on a fake license: usually spotted, and then the police are called. */
export const rentCarFake = (company: string, car: string, days: number) => call<{ caught: boolean; caseId?: number; rentalId?: number }>("rent_car_fake", { p_company: company, p_car: car, p_days: days });
export const buyCar = (dealer: string, car: string, color: string | null = null) => call<{ plate: string; total: number; insurance: number }>("buy_car", { p_dealer: dealer, p_car: car, p_color: color });
/** Selling back to the dealer (cars.json → resale): what it's worth now, and the sale. */
export const RESALE = CARS.resale;
export const resaleValue = (price: number, boughtAt: string, now: number) => {
  const months = Math.floor(Math.max(0, now - Date.parse(boughtAt)) / (30 * 86400000));
  return Math.round((price * Math.max(RESALE.floorPercent, RESALE.newPercent - RESALE.monthlyDrop * months)) / 100 / 100) * 100;
};
export const sellCar = (carId: number) => call<{ id: number; car: string; value: number }>("sell_car", { p_car: carId });
export const aed = (n: number) => `AED ${Math.round(n).toLocaleString()}`;

/** A car you can drive: one of yours (not impounded or stolen), your rental, or a car you hotwired. */
export interface Drivable {
  kind: "owned" | "rental" | "stolen";
  id: number;
  car: Car;
  plate: string;
  fuel: number;
  isStolen?: boolean;
  isReportedStolen?: boolean;
  stolenFromUser?: string;
}

export function drivables(g: Garage | null, now: number): Drivable[] {
  if (!g) return [];
  const out: Drivable[] = [];
  for (const o of g.owned) {
    const base = carOf(o.car), car = base && painted(base, o.color);
    if (car && !o.isStolen && !(o.impoundedUntil && Date.parse(o.impoundedUntil) > now)) {
      out.push({ kind: "owned", id: o.id, car, plate: o.plate, fuel: Number(o.fuel) });
    }
  }
  const r = g.rental, rc = r && carOf(r.car);
  if (r && rc && Date.parse(r.endsAt) > now) {
    out.push({ kind: "rental", id: r.id, car: rc, plate: "RENTAL", fuel: Number(r.fuel) });
  }
  for (const s of g.stolen ?? []) {
    const base = carOf(s.car), car = base && painted(base, s.color);
    if (car) {
      out.push({
        kind: "stolen",
        id: s.id,
        car,
        plate: s.plate,
        fuel: Number(s.fuel),
        isStolen: true,
        isReportedStolen: s.isReportedStolen,
        stolenFromUser: s.ownerUsername,
      });
    }
  }
  return out;
}

export interface ParkedCarView {
  id: number;
  car: string;
  color?: string | null;
  plate: string;
  dealer: string;
  price: number;
  fuel: number;
  ownerId: string;
  ownerUsername: string;
  isStolen: boolean;
  stolenBy?: string | null;
  stolenByUsername?: string | null;
  isReportedStolen: boolean;
  canDrive: boolean;
  canSteal: boolean;
}

export const getFlatParkedCar = (flatId: string) => call<ParkedCarView | null>("get_flat_parked_car", { p_flat_id: flatId });
export const attemptStealCar = (flatId: string, carId: number) => call<{ success: boolean; carId: number; car: string; plate: string; fuel: number; ownerId: string; ownerUsername: string }>("attempt_steal_car", { p_flat_id: flatId, p_car_id: carId });
export const reportStolenCar = (carId: number) => call<{ success: boolean; reportedAt: string; caseId?: number }>("report_stolen_car", { p_car_id: carId });
export const arrestStolenCarDriver = (carId: number) => call<{ arrested: boolean; caseId: number; carId: number; ownerId: string; plate: string; car: string }>("arrest_stolen_car_driver", { p_car_id: carId });
export const arrestUnlicensedDriver = (carId: number, kind: string) => call<{ arrested?: boolean; hasLicence?: boolean; caseId?: number; impounded?: boolean }>("arrest_unlicensed_driver", { p_car_id: carId, p_kind: kind });
/** Fuel (% of the tank) a trip of this many metres uses (it stands for more driving than the map distance). */
export const fuelFor = (car: Car, metres: number) => ((Math.min(metres, 60000) / 1000) * CARS.driving.fuelGameFactor * (car.per100 / 100) / car.tank) * 100;
/** What filling up from this level costs (AED). */
export const refuelCost = (car: Car, fuel: number) => Math.ceil(Math.round(car.tank * (100 - fuel) / 10) / 10 * (car.electric ? CARS.fuel.chargePerKwh : CARS.fuel.petrolPerLitre));

export const refuel = (d: Drivable) => call<{ added: number; cost: number; electric: boolean }>("refuel", { p_kind: d.kind, p_id: d.id });
export const finishDrive = (d: Drivable, metres: number, speeding: boolean) => call<{ fuel: number; fine: number }>("finish_drive", { p_kind: d.kind, p_id: d.id, p_metres: Math.round(metres), p_speeding: speeding });
/** A crash: no arrest; the RTA fine (taken now) and the car impounded (a rental goes back to the company). */
export const carAccident = (d: Drivable) => call<{ fineId: number; fine: number; paid: number; impounded: boolean; rental: boolean; accidents: number; revoked: boolean; reviewCase: number | null; officer: string | null }>("car_accident", { p_kind: d.kind, p_id: d.id });
export const releaseCar = (id: number) => call<null>("release_car", { p_id: id });

/** Parking at the destination: pay for some hours (0: didn't pay), and whether you parked inside the bay. */
export const parkCar = (d: Drivable, place: string, hours: number, good: boolean) => call<{ cost: number; paidUntil: string | null }>("park_car", { p_kind: d.kind, p_id: d.id, p_place: place, p_hours: hours, p_good: good });
export interface Fine { id: number; kind: "speeding" | "parking_unpaid" | "bad_parking" | "accident"; amount: number; paid: number; reason: string; place: string | null; issuedAt: string; seen: boolean }
/** Your RTA fines from the last 30 days (any that have just come due are charged). */
export const myFines = () => call<Fine[]>("my_fines");
export const seenFines = (ids: number[]) => call<null>("seen_fines", { p_ids: ids });
