// What a payout actually pays (src/data/life/earnings.json, enforced by the database's coin_move / earn_scaled):
// money the game creates pays `factor` of its amount, except refs on the full-pay list. Screens show this amount,
// never the amount before it, so "Collect AED 20" pays AED 20.
import EARN from "@/data/life/earnings.json";

export function paidAmount(amount: number, ref: string): number {
  if (!amount || amount <= 0) return amount;
  if (EARN.fullPay.some((p) => ref.startsWith(p))) return amount;
  return Math.max(1, Math.round(amount * EARN.factor));
}
