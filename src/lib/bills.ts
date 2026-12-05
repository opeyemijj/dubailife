"use client";

// The daily cost of living (src/data/economy/cost-of-living.json → bills): once a day you play, the server charges
// that day's bills (pay_daily_bills): everyday basics, each home you own or rent, your cars, your children. What you
// can't pay is owed and settled as soon as you have the money. Shown on the wallet page and in a notice (DailyBills).

import { supabase } from "@/lib/supabase/client";

export interface BillPart { id: string; icon: string; label: string; amount: number }
export interface BillDay { day: string; total: number; paid: number; parts: BillPart[] }
export interface PaidToday extends BillDay { fresh?: boolean; charged?: number; owed: number; new?: boolean }

/** Today's bills (charged the first time today) and anything owed, paid as far as the wallet goes. */
export async function payDailyBills(): Promise<PaidToday | null> {
  const { data, error } = await supabase().rpc("pay_daily_bills");
  return error ? null : (data as PaidToday);
}

/** The last two weeks of bills, what's owed, and what tomorrow's will be. */
export async function myBills(): Promise<{ days: BillDay[]; owed: number; next: { parts: BillPart[]; total: number } } | null> {
  const { data, error } = await supabase().rpc("my_bills");
  return error ? null : data;
}
