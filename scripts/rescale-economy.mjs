// One-off (2026-12-08): the economy was in millions (a AED 1.05M Day-1 login reward next to AED 50,000 starting cash
// and a AED 8,700 a month job), so money meant nothing. This divides every game-created amount in engagement.json by
// 100 (prices and rewards together, so they stay in proportion), then sets the headline amounts by hand.
// Real-money prices (priceAed, spending.monthlyCapAed) and non-money numbers are left alone. Kept for the record;
// running it twice would divide again.
import { readFileSync, writeFileSync } from "node:fs";

const FILE = "src/data/engagement/engagement.json";
const d = JSON.parse(readFileSync(FILE, "utf8"));
const MONEY = new Set(["aed", "gems", "prizes", "costs", "boardAed", "stageAed", "cap", "createAed", "gemsPerLevel", "gemsPerOrder",
  "helperGems", "maxAedPerShow", "maxPrice", "minPrice", "minToBreak", "monthlyGems", "orderAedPerTap", "passGems", "perfectAed",
  "refillAed", "skipGems", "skipGemsPer10Min", "slotGems", "tagPriceGems", "warPrizes"]);
const nice = (n) => {
  if (n === 0) return 0;
  const v = n / 100;
  if (v < 10) return Math.max(1, Math.round(v));
  const mag = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Math.round(v / mag) * mag;
};
function walk(o, key, path) {
  if (Array.isArray(o)) return o.map((v) => walk(v, key, path));
  if (o && typeof o === "object") {
    for (const [k, v] of Object.entries(o)) o[k] = walk(v, k, `${path}.${k}`);
    return o;
  }
  if (typeof o !== "number") return o;
  // Level games' entry / reward / mistake are { base, perLevel } in AED.
  if (MONEY.has(key) || (/levelGames\.games\.\w+\.(entry|reward|mistake)\.(base|perLevel)$/.test(path))) return nice(o);
  return o;
}
walk(d, "", "");

// Headline amounts (the review: "Make the reward 5–10% of the start cash").
d.dailyLogin.cycle.forEach((c, i) => { c.aed = [2500, 3000, 3500, 4000, 4500, 5000, 7500][i]; });
d.dailyLogin.milestones["30"].aed = 25000;
d.dailyLogin.milestones["60"].aed = 50000;
d.dailyLogin.milestones["100"].aed = 100000;
// A shift is a day's work: about AED 300–600 for a good one, 3 paid shifts a day (then practice).
d.karakRush.aedPerCoin = 3;
d.karakRush.dailyPaidShifts = 3;
for (const g of Object.values(d.levelGames.games)) g.dailyPaid = ["kfc", "mcd"].includes(g.game ?? "") ? 3 : 5;
d.levelGames.games.kfc.dailyPaid = 3;
d.levelGames.games.mcd.dailyPaid = 3;
// Inviting friends stays the way to get rich, on the new scale.
d.referralLadder = d.referralLadder.map((r) => ({ ...r, gems: { 1: 5000, 3: 12500, 10: 40000, 25: 100000 }[r.n] ?? r.gems }));
// No more selling cash for real money: the starter pack is its items.
d.starter.gems = 0;

writeFileSync(FILE, JSON.stringify(d, null, 2) + "\n");
console.log("rescaled", FILE);
