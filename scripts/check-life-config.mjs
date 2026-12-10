// Checks that the Blueprint prices and visa lengths the database charges (latest blueprint_price/visa_days migrations)
// match the app's config (src/data/life/*.json). Run: node scripts/check-life-config.mjs
import { readFileSync, readdirSync } from "node:fs";

const bp = JSON.parse(readFileSync("src/data/life/blueprint.json", "utf8"));
const visas = JSON.parse(readFileSync("src/data/life/visas.json", "utf8"));
// The newest migration that (re)defines a function holds its live definition.
const latestDef = (fn) => readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()
  .map((f) => readFileSync(`supabase/migrations/${f}`, "utf8")).filter((t) => t.includes(`function public.${fn}(`)).pop() ?? "";
const sql = latestDef("blueprint_price") + latestDef("visa_days");

let bad = 0;
for (const kind of ["housing", "commute", "telecom", "fitness"]) {
  const block = sql.match(new RegExp(`when '${kind}' then case p_id (.*?) end`))?.[1] ?? "";
  const db = Object.fromEntries([...block.matchAll(/when '(\w+)' then (\d+)/g)].map((m) => [m[1], Number(m[2])]));
  for (const o of bp[kind]) if (db[o.id] !== o.monthly) { bad++; console.error(`${kind}.${o.id}: JSON ${o.monthly} vs SQL ${db[o.id]}`); }
  if (Object.keys(db).length !== bp[kind].length) { bad++; console.error(`${kind}: option count differs`); }
}
const vblock = sql.match(/visa_days\(p_tier text\)[\s\S]*?select case p_tier (.*?) end/)?.[1] ?? "";
const vdb = Object.fromEntries([...vblock.matchAll(/when '(\w+)' then (\d+)/g)].map((m) => [m[1], Number(m[2])]));
for (const t of visas.tiers) if (vdb[t.id] !== t.days) { bad++; console.error(`visa ${t.id}: JSON ${t.days} vs SQL ${vdb[t.id]}`); }
// Scam money rules (src/data/scams/scams.json vs public.scam_rule(), and the schedule and reject reward).
const scams = JSON.parse(readFileSync("src/data/scams/scams.json", "utf8"));
const scamFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_scam_simulator.sql")).sort().pop();
const scamSql = readFileSync(`supabase/migrations/${scamFile}`, "utf8");
const order = scamSql.match(/array\[([^\]]+)\]\)\[\(d % 5\)/)?.[1].match(/'(\w+)'/g)?.map((x) => x.slice(1, -1)) ?? [];
if (order.join() !== scams.scams.map((x) => x.id).join()) { bad++; console.error(`scam order: JSON ${scams.scams.map((x) => x.id)} vs SQL ${order}`); }
const scamRandFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_scam_random.sql")).sort().pop();
const scamRandSql = readFileSync(`supabase/migrations/${scamRandFile}`, "utf8");
for (const text of [`v_bounty := ${scams.rejectReward};`, `>= ${scams.schedule.chancePct} then`, `interval '${scams.schedule.graceDays} days'`, `${scams.schedule.fromHour} * 3600 + public.scam_roll(uid, d, 'when') * ${scams.schedule.hoursWindow} * 36 / 10`]) {
  if (!scamRandSql.includes(text)) { bad++; console.error(`scam schedule: differs from SQL (${text})`); }
}
for (const sc of scams.scams) {
  const rule = JSON.parse(scamSql.match(new RegExp(`when '${sc.id}'\\s+then '([^']+)'`))?.[1] ?? "null");
  if (!rule) { bad++; console.error(`scam ${sc.id}: missing in SQL`); continue; }
  if ((rule.fixed ?? null) !== sc.loss.fixed || (rule.pct ?? null) !== sc.loss.pctOfBalance || rule.bounty !== sc.bounty) {
    bad++; console.error(`scam ${sc.id}: JSON ${JSON.stringify([sc.loss, sc.bounty])} vs SQL ${JSON.stringify(rule)}`);
  }
}
// Venture prices and revenue (src/data/economy/ventures.json vs public.venture_rule()).
const ventures = JSON.parse(readFileSync("src/data/economy/ventures.json", "utf8"));
const ecoFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_economy.sql")).sort().pop();
const ecoSql = readFileSync(`supabase/migrations/${ecoFile}`, "utf8");
for (const t of ventures.types) {
  const rule = JSON.parse(ecoSql.match(new RegExp(`when '${t.id}'\\s+then '([^']+)'`))?.[1] ?? "null");
  if (!rule || rule.cost !== t.cost || rule.daily !== t.daily) { bad++; console.error(`venture ${t.id}: JSON ${t.cost}/${t.daily} vs SQL ${JSON.stringify(rule)}`); }
}
// Season dates and the number of named titles/frames the reward rules need.
const seasons = JSON.parse(readFileSync("src/data/seasons/seasons.json", "utf8"));
const seasonFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_seasons_plus.sql")).sort().pop();
const seasonSql = readFileSync(`supabase/migrations/${seasonFile}`, "utf8");
for (const se of seasons.seasons) {
  const m = seasonSql.match(new RegExp(`when '${se.id}' then tstzrange\\('([^']+)', '([^']+)'\\)`));
  if (!m || Date.parse(m[1]) !== Date.parse(se.starts) || Date.parse(m[2]) !== Date.parse(se.ends)) { bad++; console.error(`season ${se.id}: dates differ`); }
  if (se.titles.length < 14 || se.frames.length < 9) { bad++; console.error(`season ${se.id}: needs 14 titles and 9 frames`); }
}
// System-company jobs (src/data/economy/system-jobs.json vs the seed in *_system_jobs.sql).
const sys = JSON.parse(readFileSync("src/data/economy/system-jobs.json", "utf8"));
const sysFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_system_jobs.sql")).sort().pop();
const sysSql = readFileSync(`supabase/migrations/${sysFile}`, "utf8");
for (const c of sys.companies) {
  if (!sysSql.includes(`('${c.name}', '${c.title}', ${c.weeklyWage}, ${c.shiftsPerWeek}, '${c.requirement}')`)) { bad++; console.error(`system job ${c.name}: differs from SQL`); }
}
// City services (src/data/economy/city-services.json vs *_city_services.sql): careers, interview and
// defence answer keys, illness treatments, and the police, clinic and court numbers.
const svc = JSON.parse(readFileSync("src/data/economy/city-services.json", "utf8"));
const svcFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_city_services.sql")).sort().pop();
const svcSql = readFileSync(`supabase/migrations/${svcFile}`, "utf8");
const need = (label, text) => { if (!svcSql.includes(text)) { bad++; console.error(`city services ${label}: differs from SQL (${text})`); } };
for (const c of svc.careers) need(`career ${c.name}`, `('${c.name}', '${c.title}', ${c.weeklyWage}, ${c.shiftsPerWeek}, '${c.requirement}', '${c.service}')`);
for (const [set, qs] of Object.entries(svc.interviews)) {
  if (set === "_pass") continue;
  if (set !== "_player" && !sys.companies.some((c) => c.name === set) && !svc.careers.some((c) => c.name === set)) { bad++; console.error(`interview ${set}: no such company`); }
  need(`interview ${set}`, `('${set}', '{${qs.map((q) => q.answer).join(",")}}')`);
}
for (const c of [...sys.companies, ...svc.careers]) if (!svc.interviews[c.name]) { bad++; console.error(`interview missing for ${c.name}`); }
need("defence", `('_defence', '{${svc.law.defence.map((q) => q.answer).join(",")}}')`);
need("treatments", `select case p_kind ${svc.illness.kinds.map((k) => `when '${k.id}' then ${k.treatment}`).join(" ")} end`);
need("illness kinds", `check (kind in (${svc.illness.kinds.map((k) => `'${k.id}'`).join(", ")}))`);
need("clinic fee", `coin_move(me, -${svc.illness.localClinicFee}, 'spend', 'Clinic visit`);
need("fee limits", `when 'doctor' then array[${svc.illness.fee.min}, ${svc.illness.fee.max}, ${svc.illness.fee.default}] when 'lawyer' then array[${svc.law.fee.min}, ${svc.law.fee.max}, ${svc.law.fee.default}]`);
const po = svc.police;
need("single", `when p_amount > ${po.singleOver} then`);
need("daily", `when received > ${po.receivedDayOver} then`);
need("new account", `created_at > now() - interval '${po.newAccountDays} days' into young`);
need("new account amount", `when young and p_amount > ${po.newAccountOver} then`);
need("chance", `least(${po.maxChance}, ${po.baseChance} + ${po.chancePerMillion} * p_amount / 1000000.0)`);
need("hearing", `default now() + interval '${po.hearingHours} hours'`);
need("fine", `c.held * ${po.finePercent} / 100`);
need("bounty", `coin_move(c.officer_id, ${po.officerBounty}, 'earn', 'Arrest bounty'`);
const lw = svc.law;
need("legal aid", `coin_move(me, -${lw.legalAid.fee}, 'spend', 'Legal Aid`);
need("legal aid strength", `lawyer_kind = 'aid', lawyer_fee = ${lw.legalAid.fee}, defence = ${lw.legalAid.strength}`);
need("senior", `coin_move(me, -${lw.seniorCounsel.fee}, 'spend', 'Senior Counsel`);
need("senior strength", `lawyer_kind = 'senior', lawyer_fee = ${lw.seniorCounsel.fee}, defence = ${lw.seniorCounsel.strength}`);
need("clear chance", `random() < ${lw.clearBase} + ${lw.clearPerPoint} * coalesce(c.defence, 0)`);
need("pass mark", `score >= ${svc.interviews._pass}`);
// Relationships and weddings (src/data/life/love.json vs *_love.sql).
const love = JSON.parse(readFileSync("src/data/life/love.json", "utf8"));
const loveFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_love.sql")).sort().pop();
const loveSql = readFileSync(`supabase/migrations/${loveFile}`, "utf8");
const lneed = (label, text) => { if (!loveSql.includes(text)) { bad++; console.error(`love ${label}: differs from SQL (${text})`); } };
lneed("rings", `select case p_ring ${love.rings.map((r) => `when '${r.id}' then ${r.price}`).join(" ")} end`);
lneed("date places", `select p_place in (${love.datePlaces.map((d) => `'${d.id}'`).join(", ")})`);
for (const v of love.venues) lneed(`venue ${v.id}`, `when '${v.id}' then array[${v.base}, ${v.perGuest}]`);
lneed("ceremonies", `select case p_ceremony ${love.ceremonies.map((c) => `when '${c.id}' then ${c.fee}`).join(" ")} end`);
lneed("guests", `p_guests not in (${love.guestOptions.join(", ")})`);
lneed("propose level", `r.level < ${love.levels.propose} then raise exception 'too_soon'`);
lneed("date level", `set level = level + ${love.levels.date} where`);
lneed("love level", `set level = level + ${love.levels.dailyLove} where`);
lneed("cooldown", `ended_at > now() - interval '${love.cooldownDays} days'`);
lneed("gift", `p_amount > ${love.maxGift} then raise exception 'amount_out_of_range'`);
lneed("i do before", `starts_at - interval '${love.iDoWindow.beforeMinutes} minutes' then raise exception 'too_early'`);
lneed("i do after", `starts_at + interval '${love.iDoWindow.afterMinutes} minutes' then raise exception 'too_late'`);
for (const [id, r] of Object.entries(love.roles)) lneed(`role ${id}`, `when '${id}' then ${r.max}`);
// Seminars and tickets (*_tickets_seminars.sql): event lengths and the ticket price limit.
const tixFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_tickets_seminars.sql")).sort().pop();
if (tixFile) {
  const tix = readFileSync(`supabase/migrations/${tixFile}`, "utf8");
  const pk = JSON.parse(readFileSync("src/data/life/parties.json", "utf8"));
  for (const text of [
    `when 'house_party' then ${pk.kinds.house_party.hours} when 'dinner' then ${pk.kinds.dinner.hours} when 'seminar' then ${pk.kinds.seminar.hours} else ${pk.kinds.club_night.hours} end`,
    `p_price > ${pk.tickets.maxPrice} then raise exception 'bad_price'`,
    `check (ticket_price between 0 and ${pk.tickets.maxPrice})`,
  ]) if (!tix.includes(text)) { bad++; console.error(`tickets: differs from SQL (${text})`); }
}
// Club promoters (src/data/economy/promoters.json vs *_promoters.sql): the career, interview, limits and commission.
const promo = JSON.parse(readFileSync("src/data/economy/promoters.json", "utf8"));
const promoFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_promoters.sql")).sort().pop();
if (promoFile) {
  const promoSql = readFileSync(`supabase/migrations/${promoFile}`, "utf8");
  const pc = promo.career;
  for (const text of [
    `('${pc.name}', '${pc.title}', ${pc.weeklyWage}, ${pc.shiftsPerWeek}, '${pc.requirement}', '${pc.service}')`,
    `('${pc.name}', '{${promo.interview.map((q) => q.answer).join(",")}}')`,
    `then ${promo.maxGuests} else ${JSON.parse(readFileSync("src/data/life/parties.json", "utf8")).maxGuests} end`,
    `then ${promo.maxEvents} else 3 end`,
    `coin_move(i.host_id, ${promo.commission}, 'earn', 'Promoter commission'`,
    `count(*) * ${promo.commission}`,
  ]) if (!promoSql.includes(text)) { bad++; console.error(`promoters: differs from SQL (${text})`); }
}
// Family (src/data/life/family.json vs *_family.sql): partners, finding out, pregnancy, care and nannies.
const fam = JSON.parse(readFileSync("src/data/life/family.json", "utf8"));
const famFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_family.sql")).sort().pop();
if (famFile) {
  const famSql = readFileSync(`supabase/migrations/${famFile}`, "utf8");
  const fneed2 = (label, text) => { if (!famSql.includes(text)) { bad++; console.error(`family ${label}: differs from SQL (${text})`); } };
  fneed2("max wives", `when 'man' then public.partner_count(p_user) < ${fam.maxWives}`);
  fneed2("discovery chance", `% 100) < ${fam.discovery.chancePercent} then`);
  fneed2("hearts lost", `greatest(0, level - ${fam.discovery.heartsLost})`);
  fneed2("pregnancy", `now() + interval '${fam.pregnancyDays} days'`);
  fneed2("care actions", `action in (${fam.care.map((c) => `'${c.id}'`).join(", ")})`);
  fneed2("care window", `day > d - ${fam.careWindowDays}`);
  fneed2("nanny days", `days := case p_plan ${fam.nanny.map((n) => `when '${n.id}' then ${n.days}`).join(" ")} end`);
  fneed2("nanny prices", `price := case p_plan ${fam.nanny.map((n) => `when '${n.id}' then ${n.price}`).join(" ")} end`);
  fneed2("relations", `relation in (${fam.relations.map((r) => `'${r.id}'`).join(", ")})`);
}
// The marathon (src/data/life/marathon.json vs *_marathon.sql).
const mar = JSON.parse(readFileSync("src/data/life/marathon.json", "utf8"));
const marFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_marathon.sql")).sort().pop();
const marSql = readFileSync(`supabase/migrations/${marFile}`, "utf8");
const mneed = (label, text) => { if (!marSql.includes(text)) { bad++; console.error(`marathon ${label}: differs from SQL (${text})`); } };
mneed("day", `isodow from s at time zone 'Asia/Dubai') = ${mar.startDow}`);
mneed("hour", `interval '${mar.startHour} hours'`);
mneed("window", `s + interval '${mar.windowMinutes} minutes' > p_at`);
mneed("course", `least(p_distance, elapsed * ${mar.maxSpeed} + 25, ${mar.courseMetres})`);
mneed("finish", `if d >= ${mar.courseMetres} then`);
{ const f = readdirSync("supabase/migrations").filter((x) => x.endsWith("_marathon_push.sql")).sort().pop();
  if (!readFileSync(`supabase/migrations/${f}`, "utf8").includes(`now() < r - interval '${mar.pushMinutes} minutes'`)) { bad++; console.error("marathon push minutes differ from SQL"); } }
mneed("prizes", `prizes bigint[] := array[${mar.prizes.join(", ")}]`);
mneed("points", `'wellbeing', ${mar.finisherPoints}, 'marathon:'`);
// Cars (src/data/cars/cars.json vs *_cars.sql): prices, who offers what, and the fees.
const cars = JSON.parse(readFileSync("src/data/cars/cars.json", "utf8"));
const carFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_cars.sql")).sort().pop();
const carSql = readFileSync(`supabase/migrations/${carFile}`, "utf8");
// Prices and stock are redefined by later migrations (the driving one added the Tesla): read the newest.
const driveFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_driving.sql")).sort().pop();
const driveSql = readFileSync(`supabase/migrations/${driveFile}`, "utf8");
const cneed = (label, text, sql = carSql) => { if (!sql.includes(text)) { bad++; console.error(`cars ${label}: differs from SQL (${text})`); } };
// Prices, stock and tanks are redefined whenever cars are added (sports cars: *_sports_cars_catalogue.sql): the newest of each.
const priceSql = latestDef("car_price"), offerSql = latestDef("car_offered"), energySql = latestDef("car_energy");
for (const c of cars.cars) cneed(`price ${c.id}`, `when '${c.id}' then array[${c.price}, ${c.day}]`, priceSql);
for (const r of cars.rentals) cneed(`fleet ${r.id}`, `when p_place = '${r.id}' and p_car in (${r.fleet.map((x) => `'${x}'`).join(", ")}) then 'rent'`, offerSql);
for (const d of cars.dealers) cneed(`stock ${d.id}`, `when p_place = '${d.id}' and p_car in (${d.stock.map((x) => `'${x}'`).join(", ")}) then 'buy'`, offerSql);
// Big Missions (src/data/social/missions.json → mission_config()).
{
  const bm = JSON.parse(readFileSync("src/data/social/missions.json", "utf8"));
  const m = latestDef("mission_config").match(/select '(\{.*?\})'::jsonb/)?.[1];
  const want = { joinMinutes: bm.joinMinutes, missions: bm.missions.map(({ id, target, aed }) => ({ id, target, aed })) };
  if (!m || JSON.stringify(JSON.parse(m)) !== JSON.stringify(want)) { bad++; console.error("big missions: differ from SQL"); }
}
// Family trips (src/data/flights/trips.json → trip_rule()).
{
  const t = JSON.parse(readFileSync("src/data/flights/trips.json", "utf8"));
  const m = latestDef("trip_rule").match(/select '(\{.*?\})'::jsonb/)?.[1];
  if (!m || JSON.stringify(JSON.parse(m)) !== JSON.stringify({ kidFare: t.kidFare, inviteHours: t.inviteHours })) { bad++; console.error("family trips: differ from SQL"); }
  for (const p of t.purposes) if (!latestDef("book_family_trip").includes(`'${p.id}'`)) { bad++; console.error(`family trips: purpose ${p.id} not in SQL`); }
}
// The invite draw (src/data/social/draw.json → draw_config()).
{
  const d = JSON.parse(readFileSync("src/data/social/draw.json", "utf8"));
  const dc = latestDef("draw_config"), m = dc.slice(dc.indexOf("function public.draw_config(")).match(/select '(\{.*?\})'::jsonb/)?.[1];
  const want = { id: d.id, prizeAed: d.prizeAed, target: d.target, joinMinutes: d.joinMinutes, ...(d.verifiedFriends !== undefined ? { verifiedFriends: d.verifiedFriends } : {}), startsAt: d.startsAt, endsAt: d.endsAt };
  if (!m || JSON.stringify(JSON.parse(m)) !== JSON.stringify(want)) { bad++; console.error("invite draw: differs from SQL"); }
}
// The verify-email reward (src/data/life/verify-email.json → verify_reward_rule()).
{
  const v = JSON.parse(readFileSync("src/data/life/verify-email.json", "utf8"));
  const vr = latestDef("verify_reward_rule"), m = vr.slice(vr.indexOf("function public.verify_reward_rule(")).match(/select '(\{.*?\})'::jsonb/)?.[1];
  if (!m || JSON.stringify(JSON.parse(m)) !== JSON.stringify({ aed: v.aed, ref: v.ref })) { bad++; console.error("verify-email reward: differs from SQL"); }
  const fp = JSON.parse(readFileSync("src/data/life/earnings.json", "utf8")).fullPay;
  if (!fp.some((x) => v.ref.startsWith(x))) { bad++; console.error("verify-email reward: ref isn't full pay in earnings.json"); }
}
// Earnings: what the game pays outside invites and parties (src/data/life/earnings.json → earn_rule()).
{
  const { _note, ...want } = JSON.parse(readFileSync("src/data/life/earnings.json", "utf8"));
  const m = latestDef("earn_rule").match(/select '(\{.*?\})'::jsonb/)?.[1];
  if (!m || JSON.stringify(JSON.parse(m)) !== JSON.stringify(want)) { bad++; console.error("earnings: differ from SQL"); }
  if (!latestDef("coin_move").includes("earn_scaled(p_delta, p_ref)")) { bad++; console.error("earnings: coin_move doesn't scale payouts"); }
}
// Car resale (cars.json → resale vs car_resale_rule()).
{
  const m = latestDef("car_resale_rule").match(/select '(\{[^']+\})'::jsonb/)?.[1];
  const { _note, ...want } = cars.resale;
  if (!m || JSON.stringify(JSON.parse(m)) !== JSON.stringify(want)) { bad++; console.error("cars resale: differs from SQL"); }
}
// Car paint (cars.json → paints vs car_paint_rule()).
{
  const paintSql = latestDef("car_paint_rule").match(/select '(\{[^']+\})'::jsonb/)?.[1];
  const want = { respray: cars.paints.respray, colors: cars.paints.colors.map((c) => c.hex.toLowerCase()) };
  if (!paintSql || JSON.stringify(JSON.parse(paintSql)) !== JSON.stringify(want)) { bad++; console.error("car paints: JSON differs from SQL"); }
  if (new Set(want.colors).size !== want.colors.length) { bad++; console.error("car paints: a colour is listed twice"); }
}
// Driving (cars.json → each car's tank and use, fuel, driving vs *_driving.sql).
for (const c of cars.cars) cneed(`energy ${c.id}`, `when '${c.id}' then array[${c.tank}, ${c.per100}, ${c.electric ? 1 : 0}]`, energySql);
const dr = cars.driving;
for (const [label, text] of [["petrol", `else ${cars.fuel.petrolPerLitre} end`], ["charge", `when e[3] = 1 then ${cars.fuel.chargePerKwh} else`],
  ["speeding fine", `fine := ${dr.speedingFine};`], ["fuel factor", `/ 1000.0 * ${dr.fuelGameFactor} * e[2] / 100`],
  ["impound", `impounded_until = now() + interval '${dr.impoundDays} days'`],
  ["release", `-${dr.releaseFee}, 'spend', 'Car released`]]) cneed(`driving ${label}`, text, driveSql);
// A crash: a fine and the impound, no arrest (*_accident_no_arrest.sql).
{
  const acFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_accident_no_arrest.sql") || f.endsWith("_officer_accident_review.sql")).sort().pop();
  const acSql = readFileSync(`supabase/migrations/${acFile}`, "utf8");
  for (const [label, text] of [["fine", `fine bigint := ${dr.accidentFine};`], ["impound", `impounded_until = now() + interval '${dr.impoundDays} days'`], ["revoke", `if n >= ${dr.revokeAfterAccidents} and`]])
    if (!acSql.includes(text)) { bad++; console.error(`accident ${label}: cars.json differs from ${acFile}`); }
  // The officer's review of an accident report (city-services.json → police).
  const pol = svc.police;
  for (const [label, text] of [["review", `'review', now() + interval '${pol.accidentReviewHours} hours', fid)`], ["hearing", `status = 'open', hearing_at = now() + interval '${pol.hearingHours} hours'`]])
    if (acFile.endsWith("_officer_accident_review.sql") && !acSql.includes(text)) { bad++; console.error(`officer ${label}: city-services.json differs from ${acFile}`); }
}
cneed("days", `p_days not in (${cars.rentDays.join(", ")})`);
cneed("discounts", `case p_days when 7 then ${(1 - cars.weekDiscount).toFixed(2)} when 30 then ${(1 - cars.monthDiscount).toFixed(2)} else 1 end`);
cneed("deposit", `days, cost, deposit, ends_at) values (me, p_car, p_company, p_days, cost, ${cars.deposit},`);
cneed("insurance", `ins := greatest(${cars.minInsurance}, price * ${cars.insurancePercent} / 100)`);
cneed("registration", `-(price + ins + ${cars.registration})`);
// Parking (cars.json → parking vs *_parking.sql).
const pk = cars.parking;
const pkFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_parking.sql")).sort().pop();
const pkSql = readFileSync(`supabase/migrations/${pkFile}`, "utf8");
for (const [label, text] of [["rate", `cost := p_hours * ${pk.perHour};`], ["hours", `p_hours not in (0, ${pk.hours.join(", ")})`],
  ["unpaid fine", `'parking_unpaid', ${pk.unpaidFine},`], ["bad parking fine", `'bad_parking', ${pk.badParkingFine},`],
  ["unpaid delay", `mins => ${pk.unpaidAfterMinutes[0]} + floor(random() * ${pk.unpaidAfterMinutes[1] - pk.unpaidAfterMinutes[0] + 1})`],
  ["bad delay", `mins => ${pk.badAfterMinutes[0]} + floor(random() * ${pk.badAfterMinutes[1] - pk.badAfterMinutes[0] + 1})`],
  ["speeding fine", `fine := ${dr.speedingFine};`], ["fuel factor", `/ 1000.0 * ${dr.fuelGameFactor} * e[2] / 100`]]) cneed(`parking ${label}`, text, pkSql);
// The fake licence (cars.json → fakeLicence vs *_fake_licence.sql).
const fl = cars.fakeLicence;
const flFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_fake_licence.sql")).sort().pop();
const flSql = readFileSync(`supabase/migrations/${flFile}`, "utf8");
for (const [label, text] of [["caught", `if random() < ${fl.caughtChance} then`], ["on return", `if r.fake and random() < ${fl.caughtOnReturnChance} then`],
  ["custody", `now() + interval '${fl.custodyHours} hours'`], ["fine", `when c.kind = 'fake_licence' then ${fl.fine} else`], ["bail", `-${fl.bail}, 'spend', 'Bail'`]]) {
  if (!flSql.includes(text)) { bad++; console.error(`fake licence ${label}: differs from SQL (${text})`); }
}
// Life goals (src/data/life/goals.json vs *_goals.sql): steps, rewards, pillars, the plan bonus, savings target and order rules.
const goals = JSON.parse(readFileSync("src/data/life/goals.json", "utf8"));
const goalFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_goals.sql")).sort().pop();
// Later migrations redefine some goal functions (the fun migration changed the love steps): read them too.
const funFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_fun.sql")).sort().pop();
const funSql = readFileSync(`supabase/migrations/${funFile}`, "utf8");
const goalSql = readFileSync(`supabase/migrations/${goalFile}`, "utf8") + funSql;
const gneed = (label, text) => { if (!goalSql.includes(text)) { bad++; console.error(`goals ${label}: differs from SQL (${text})`); } };
for (const g of goals.goals) {
  gneed(`steps ${g.id}`, `when '${g.id}' then array[${g.steps.map((s) => `'${s.done}'`).join(", ")}]`);
  gneed(`reward ${g.id}`, `when '${g.id}' then array[${g.aed}, ${g.xp}]`);
  if (g.pillar !== "career") gneed(`pillar ${g.id}`, `when '${g.id}' then '${g.pillar}'`);
  else if (new RegExp(`when '${g.id}' then '(learning|wellbeing|scam)'`).test(goalSql)) { bad++; console.error(`goals pillar ${g.id}: SQL isn't career`); }
}
gneed("all goals", `all_goals text[] := array[${goals.goals.map((g) => `'${g.id}'`).join(", ")}]`);
gneed("pinned", `p_order[1] <> '${goals.pinned[0]}' or p_order[2] <> '${goals.pinned[1]}'`);
for (const [later, first] of goals.after) gneed(`order ${later}`, `array_position(p_order, '${later}') < array_position(p_order, '${first}')`);
gneed("plan xp", `'career', ${goals.planXp}, 'goal:plan:'`);
// Tourist goals (goals.json tourist): their steps, rewards and pillars, the set and the hotel first; the visit rule.
for (const g of goals.tourist.goals) {
  gneed(`steps ${g.id}`, `when '${g.id}' then array[${g.steps.map((s) => `'${s.done}'`).join(", ")}]`);
  gneed(`reward ${g.id}`, `when '${g.id}' then array[${g.aed}, ${g.xp}]`);
  if (g.pillar !== "career") gneed(`pillar ${g.id}`, `when '${g.id}' then '${g.pillar}'`);
}
gneed("tourist goals", `tourist_goals text[] := array[${goals.tourist.order.map((id) => `'${id}'`).join(", ")}]`);
gneed("tourist first", `if p_order[1] = '${goals.tourist.pinned[0]}' then`);
for (const id of goals.tourist.order) if (!goals.tourist.goals.some((g) => g.id === id) && !goals.goals.some((g) => g.id === id)) { bad++; console.error(`tourist goal ${id}: not in goals.json`); }
{
  const vv = visas.visit;
  gneed("visit rule", `'{"days":${vv.days},"fee":${vv.fee},"finePerDay":${visas.overstayFinePerDay},"opensDaysBefore":${vv.opensDaysBefore}}'`);
}
gneed("save target", `select ${goals.save.months} * public.blueprint_monthly(p_user, blueprint)`);
gneed("save fallback", `, ${goals.save.fallback})::bigint`);
// Daily missions, the mystery box and savings (src/data/life/missions.json vs *_missions.sql).
const mis = JSON.parse(readFileSync("src/data/life/missions.json", "utf8"));
const misFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_missions.sql") && !f.endsWith("_big_missions.sql")).sort().pop();
const misSql = readFileSync(`supabase/migrations/${misFile}`, "utf8");
const mneed2 = (label, text) => { if (!misSql.includes(text)) { bad++; console.error(`missions ${label}: differs from SQL (${text})`); } };
for (const id of Object.keys(mis.missions)) mneed2(`check ${id}`, `when '${id}' then `);
mneed2("xp", `${mis.xp}, 'mission:'`);
mneed2("box xp", `'wellbeing', ${mis.box.xp}, 'box:'`);
let cum = 0;
mneed2("box odds", "prize := case " + mis.box.odds.map((o, i) => { cum += o.chance; return i === mis.box.odds.length - 1 ? `else ${o.aed} end` : `when r < ${cum} then ${o.aed}`; }).join(" ") + ";");
for (const [id, m] of Object.entries(mis.missions)) {
  const sqlPillar = ["shift", "apply"].includes(id) ? "career" : ["lesson", "driving"].includes(id) ? "learning" : "wellbeing";
  if (m.pillar !== sqlPillar) { bad++; console.error(`missions pillar ${id}: ${m.pillar} in JSON, ${sqlPillar} in SQL`); }
}
// Life & Fun (src/data/life/fun.json vs *_fun.sql): each goal's check, count and XP, the kinds, the weekend card.
const fun = JSON.parse(readFileSync("src/data/life/fun.json", "utf8"));
const fneed = (label, text) => { if (!funSql.includes(text)) { bad++; console.error(`fun ${label}: differs from SQL (${text})`); } };
for (const g of fun.goals) fneed(`goal ${g.id}`, `when '${g.id}' then array['${g.check}', '${g.count}', '${g.xp}']`);
fneed("goal list", `ids text[] := array[${fun.goals.map((g) => `'${g.id}'`).join(", ")}]`);
fneed("kinds", `check (kind in (${fun.kinds.map((k) => `'${k}'`).join(", ")}))`);
fneed("weekend need", `, 1), 0) < ${fun.weekend.need} then raise exception 'not_done'`);
fneed("weekend xp", `id := 'weekend:' || sat; xp := ${fun.weekend.xp};`);
fneed("weekend options", `kind in (${fun.weekend.options.filter((o) => o.id !== "date").map((o) => `'${o.id}'`).join(", ")})`);
// Interior decorators (src/data/home/decorators.json vs *_decorators.sql): the career, interview answers, fee limits,
// the timings and each look's finishing touches.
const dec = JSON.parse(readFileSync("src/data/home/decorators.json", "utf8"));
const decFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_decorators.sql")).sort().pop();
const decSql = readFileSync(`supabase/migrations/${decFile}`, "utf8");
const dneed = (label, text) => { if (!decSql.includes(text)) { bad++; console.error(`decorators ${label}: differs from SQL (${text})`); } };
const dc = dec.career;
dneed("career", `('${dc.name}', '${dc.title}', ${dc.weeklyWage}, ${dc.shiftsPerWeek}, '${dc.requirement}', '${dc.service}')`);
dneed("interview", `('${dc.name}', '{${dec.interview.map((q) => q.answer).join(",")}}')`);
dneed("fee limits", `when 'decorator' then array[${dec.fee.min}, ${dec.fee.max}, ${dec.fee.default}]`);
dneed("local minutes", `then now() + interval '${dec.minutes} minutes' end`);
for (const s of dec.studios) dneed(`touches ${s.id}`, `when '${s.id}' then array[${s.touches.map((t) => `'${t}'`).join(", ")}]`);
const decCallFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_decor_house_calls.sql")).sort().pop();
const decCallSql = readFileSync(`supabase/migrations/${decCallFile}`, "utf8");
if (!decCallSql.includes(`interval '${dec.abandonHours} hours'`)) { bad++; console.error(`decorators: differs from SQL (abandonHours)`); }
// The budget limits live in the newest request_decorator / request_hall_decorator.
for (const fn of ["request_decorator", "request_hall_decorator"]) {
  if (!latestDef(fn).includes(`p_budget < ${dec.budget.min} or p_budget > ${dec.budget.max}`)) { bad++; console.error(`decorators: ${fn} budget differs from SQL`); }
}
// Parties (src/data/life/parties.json vs *_events.sql): decoration prices, arrival rewards, guest limit and reminders.
const parties = JSON.parse(readFileSync("src/data/life/parties.json", "utf8"));
const evFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_events.sql")).sort().pop();
const evSql = readFileSync(`supabase/migrations/${evFile}`, "utf8");
const pr = parties.rewards;
for (const text of [
  ...parties.decor.map((d) => `when '${d.id}' then ${d.price}`),
  `paid := ${pr.hostPerGuest} + case when fresh then ${pr.hostPerNewPlayer} else 0 end;`,
  `created_at > now() - interval '${pr.newPlayerDays} days'`,
  `add_points(i.host_id, 'wellbeing', ${pr.hostPoints},`,
  `add_points(me, 'wellbeing', ${pr.guestPoints},`,
  `p_max > ${parties.maxGuests}`,
  `now() + interval '${parties.reminderMinutes} minutes'`,
  `when 'house_party' then ${parties.kinds.house_party.hours} when 'dinner' then ${parties.kinds.dinner.hours} else ${parties.kinds.club_night.hours} end`,
]) {
  if (!evSql.includes(text)) { bad++; console.error(`parties: differs from SQL (${text.slice(0, 80)})`); }
}
// Pool parties (*_pool_parties.sql) redefine create_event: the same lengths, with pool parties as long as club nights.
const poolFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_pool_parties.sql")).sort().pop();
if (poolFile) {
  const poolSql = readFileSync(`supabase/migrations/${poolFile}`, "utf8");
  const hours = `when 'house_party' then ${parties.kinds.house_party.hours} when 'dinner' then ${parties.kinds.dinner.hours} else ${parties.kinds.club_night.hours} end`;
  if (!poolSql.includes(hours)) { bad++; console.error("parties: pool_parties.sql party lengths differ"); }
  if (parties.kinds.pool_party.hours !== parties.kinds.club_night.hours) { bad++; console.error("parties: pool_party.hours must equal club_night.hours (SQL gives both the same)"); }
}
// Penalties (cars.json → driving.revokeAfterAccidents vs *_penalties.sql).
const penFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_penalties.sql")).sort().pop();
const penSql = readFileSync(`supabase/migrations/${penFile}`, "utf8");
if (!penSql.includes(`if n >= ${cars.driving.revokeAfterAccidents} and public.has_licence(me) then`)) { bad++; console.error("penalties: accident limit differs from SQL"); }
// 3D attraction games (src/data/arcade/games.json vs public.arcade_rule()).
const arcade = JSON.parse(readFileSync("src/data/arcade/games.json", "utf8"));
const arcadeSql = latestDef("arcade_rule");
const arcadeIds = [...arcadeSql.matchAll(/when '(\w+)'\s+then '/g)].map((m) => m[1]);
if (arcadeIds.length !== arcade.games.length) { bad++; console.error(`arcade: ${arcade.games.length} games in JSON vs ${arcadeIds.length} in SQL`); }
for (const gm of arcade.games) {
  const rule = JSON.parse(arcadeSql.match(new RegExp(`when '${gm.id}'\\s+then '([^']+)'`))?.[1] ?? "null");
  if (!rule || ["perStar", "dailyCap", "maxScore", "maxLevel"].some((k) => rule[k] !== gm[k])) { bad++; console.error(`arcade ${gm.id}: JSON vs SQL ${JSON.stringify(rule)}`); }
}
// Hospital scans and births (family.json "maternity" vs *_maternity.sql).
const mat = JSON.parse(readFileSync("src/data/life/family.json", "utf8")).maternity;
const matFile = readdirSync("supabase/migrations").filter((f) => f.endsWith("_maternity.sql")).sort().pop();
const matSql = matFile ? readFileSync(`supabase/migrations/${matFile}`, "utf8") : "";
for (const text of [`(array[${mat.scanFromDay.join(", ")}])[p_stage]`, `interval '${mat.deliverHoursBefore} hours'`, `p_id in (${mat.hospitals.map((h) => `'${h}'`).join(", ")})`]) {
  if (!matSql.includes(text)) { bad++; console.error(`maternity: differs from SQL (${text})`); }
}
// Event halls (src/data/venues/halls.json vs *_halls.sql).
const halls = JSON.parse(readFileSync("src/data/venues/halls.json", "utf8"));
const hallSql = latestDef("hall_rule") + latestDef("hall_vendor_price") + latestDef("book_hall");
for (const h of halls.halls) {
  const rule = JSON.parse((hallSql.match(new RegExp(`when '${h.id}'\\s+then '((?:[^']|'')+)'`))?.[1] ?? "null").replace(/''/g, "'"));
  if (!rule || rule.place !== h.place || rule.base !== h.base || rule.perGuest !== h.perGuest || rule.capacity !== h.capacity || rule.name !== h.name) { bad++; console.error(`hall ${h.id}: JSON vs SQL ${JSON.stringify(rule)}`); }
}
for (const v of halls.vendors) {
  const text = v.perGuest ? `when '${v.id}' then ${v.perGuest} * p_guests` : `when '${v.id}' then ${v.price}`;
  if (!hallSql.includes(text)) { bad++; console.error(`hall vendor ${v.id}: differs from SQL`); }
}
if (!hallSql.includes(`interval '${halls.slotHours} hours'`)) { bad++; console.error("halls: slotHours differs from SQL"); }
if (!hallSql.includes(`p_guests not in (${halls.guestOptions.join(", ")})`)) { bad++; console.error("halls: guestOptions differ from SQL"); }
if (!hallSql.includes(`p_type not in (${halls.types.map((t) => `'${t.id}'`).join(", ")})`)) { bad++; console.error("halls: event types differ from SQL"); }
// Social rewards (src/data/social/rewards.json vs public.social_rewards_config()): the same JSON, minus the note.
{
  const rewards = JSON.parse(readFileSync("src/data/social/rewards.json", "utf8"));
  delete rewards._note;
  const sqlJson = latestDef("social_rewards_config").match(/social_rewards_config\(\)[\s\S]*?select '(\{.*?\})'::jsonb/)?.[1];
  const norm = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
  if (!sqlJson || norm(JSON.parse(sqlJson)) !== norm(rewards)) { bad++; console.error("social rewards: JSON differs from SQL"); }
}
// Autodrome entry fees and prize split (src/data/autodrome/entry.json vs race_entry_rules(), minus the note).
{
  const entry = JSON.parse(readFileSync("src/data/autodrome/entry.json", "utf8"));
  delete entry._note;
  const sqlJson = latestDef("race_entry_rules").match(/race_entry_rules\(\)[\s\S]*?select '(\{.*?\})'::jsonb/)?.[1];
  const norm = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
  if (!sqlJson || norm(JSON.parse(sqlJson)) !== norm(entry)) { bad++; console.error("autodrome prizes: JSON differs from SQL"); }
  if (!readdirSync("supabase/migrations").some((f) => readFileSync(`supabase/migrations/${f}`, "utf8").includes(`check (max_racers between 2 and ${entry.maxRacers})`))) { bad++; console.error("autodrome: maxRacers differs from SQL"); }
  if (entry.split.reduce((a, b) => a + b, 0) !== 100) { bad++; console.error("autodrome: the split must add up to 100"); }
  // Tracks (src/data/autodrome/tracks.json vs race_track_rules(): each track's id and fastest possible lap).
  const tracks = JSON.parse(readFileSync("src/data/autodrome/tracks.json", "utf8")).tracks;
  const trackSql = latestDef("race_track_rules").match(/race_track_rules\(\)[\s\S]*?select '(\{.*?\})'::jsonb/)?.[1];
  const wantTracks = Object.fromEntries(tracks.map((t) => [t.id, t.minLapMs]));
  if (!trackSql || JSON.stringify(JSON.parse(trackSql)) !== JSON.stringify(wantTracks)) { bad++; console.error("autodrome tracks: JSON differs from SQL"); }
  // Horses, camels and superbikes (src/data/racing/sports.json vs race_sport_rules(): each sport's tracks and mounts; cars the circuits).
  const sports = JSON.parse(readFileSync("src/data/racing/sports.json", "utf8")).sports;
  const sportSql = latestDef("race_sport_rules").match(/race_sport_rules\(\)[\s\S]*?select '(\{.*?\})'::jsonb/)?.[1];
  const circuits = tracks.filter((t) => !t.sport).map((t) => t.id);
  const wantSports = { car: { tracks: circuits }, ...Object.fromEntries(sports.map((sp) => [sp.id, { tracks: sp.id === "bike" ? circuits : tracks.filter((t) => t.sport === sp.id).map((t) => t.id), mounts: sp.mounts.map((m) => m.id) }])) };
  if (!sportSql || JSON.stringify(JSON.parse(sportSql)) !== JSON.stringify(wantSports)) { bad++; console.error("racing sports: JSON differs from SQL"); }
  // Posts and comments (src/data/social/rules.json vs social_rules(): lengths, rate limits, blocked words).
  const socialRules = JSON.parse(readFileSync("src/data/social/rules.json", "utf8"));
  const socialSql = latestDef("social_rules").match(/social_rules\(\)[\s\S]*?select '(\{.*?\})'::jsonb/)?.[1];
  const { _note: _sn, ...wantSocial } = socialRules;
  if (!socialSql || JSON.stringify(JSON.parse(socialSql)) !== JSON.stringify(wantSocial)) { bad++; console.error("social rules: JSON differs from SQL"); }
  // The tuning garage (src/data/cars/tuning.json vs car_tuning_rule(): the minimum and each part's stage prices).
  const tuning = JSON.parse(readFileSync("src/data/cars/tuning.json", "utf8"));
  const tuneSql = latestDef("car_tuning_rule").match(/car_tuning_rule\(\)[\s\S]*?select '(\{.*?\})'::jsonb/)?.[1];
  const wantTune = { minCost: tuning.minCost, ...Object.fromEntries(tuning.parts.map((p) => [p.id, p.costPct])) };
  if (!tuneSql || JSON.stringify(JSON.parse(tuneSql)) !== JSON.stringify(wantTune)) { bad++; console.error("tuning garage: JSON differs from SQL"); }
  for (const p of tuning.parts) if (p.costPct.length !== 3 || p.boost.length !== 3 || p.stages.length !== 3) { bad++; console.error(`tuning ${p.id}: needs three stages`); }
}
// Flight fares and duty free (src/data/flights/flights.json vs flight_fare() and duty_free_price()).
{
  const fl = JSON.parse(readFileSync("src/data/flights/flights.json", "utf8"));
  const fareSql = latestDef("flight_fare"), dfSql = latestDef("duty_free_price");
  for (const r of fl.routes) {
    if (!fareSql.includes(`('${r.from}', '${r.to}')`)) { bad++; console.error(`flight ${r.from}→${r.to}: route missing in SQL`); }
    for (const [cls, fare] of Object.entries(r.fares)) if (!fareSql.includes(`when '${cls}' then ${fare}`)) { bad++; console.error(`flight ${r.from}→${r.to} ${cls}: fare differs from SQL`); }
  }
  for (const it of fl.dutyFree) if (!dfSql.includes(`when '${it.id}' then ${it.price}`)) { bad++; console.error(`duty free ${it.id}: price differs from SQL`); }
}
// Hotel suites and room service (src/data/hotels/suites.json vs hotel_suite_rule() and hotel_service_price()).
{
  const hotels = JSON.parse(readFileSync("src/data/hotels/suites.json", "utf8"));
  const suiteSql = latestDef("hotel_suite_rule"), svcSql = latestDef("hotel_service_price");
  for (const su of hotels.suites) if (!suiteSql.includes(`when '${su.id}' then ${su.perNight}`)) { bad++; console.error(`hotel suite ${su.id}: price differs from SQL`); }
  for (const it of hotels.roomService) if (!svcSql.includes(`when '${it.id}' then ${it.price}`)) { bad++; console.error(`room service ${it.id}: price differs from SQL`); }
  if (!latestDef("book_hotel").includes(`p_nights not in (${hotels.nights.join(", ")})`)) { bad++; console.error("hotel nights differ from SQL"); }
}
// Quick courses (src/data/academy/quick-courses.json vs quick_course_rule() and quick_course_min_seconds()).
{
  const qc = JSON.parse(readFileSync("src/data/academy/quick-courses.json", "utf8"));
  const ruleSql = latestDef("quick_course_rule"), minSql = latestDef("quick_course_min_seconds");
  for (const c of qc.courses) {
    const want = `when '${c.id}' then '{"fee": ${c.fee}, "city": "${c.city}", "key": [${c.quiz.map((x) => x.answer).join(", ")}]}'`;
    if (!ruleSql.includes(want)) { bad++; console.error(`quick course ${c.id}: fee, city or answers differ from SQL`); }
    if (c.quiz.some((x) => x.answer < 0 || x.answer >= x.options.length)) { bad++; console.error(`quick course ${c.id}: an answer is out of range`); }
  }
  if (!minSql.includes(`select ${qc.minSeconds} `)) { bad++; console.error("quick courses: shortest study time differs from SQL"); }
}
// Visas (src/data/flights/visas.json vs visa_rule() and visa_country()).
{
  const vz = JSON.parse(readFileSync("src/data/flights/visas.json", "utf8"));
  const ruleSql = latestDef("visa_rule"), countrySql = latestDef("visa_country");
  for (const [id, c] of Object.entries(vz.countries)) {
    if (!ruleSql.includes(`when '${id}' then`)) { bad++; console.error(`visa ${id}: country missing in SQL`); }
    for (const k of c.kinds) if (!ruleSql.includes(`when '${k.id}' then '{"fee": ${k.fee}, "days": ${k.days}, "review": ${c.reviewSeconds}}'`)) { bad++; console.error(`visa ${id}/${k.id}: fee, days or review differ from SQL`); }
  }
  for (const [city, country] of Object.entries(vz.cityCountry)) if (!countrySql.includes(`when '${city}' then '${country}'`)) { bad++; console.error(`visa: ${city} → ${country} missing in SQL`); }
}
// The Abu Dhabi Passport (src/data/abuDhabi/passport.json vs passport_stamp_ok(), passport_reward(), passport_size()).
{
  const pp = JSON.parse(readFileSync("src/data/abuDhabi/passport.json", "utf8"));
  const okSql = latestDef("passport_stamp_ok"), rewardSql = latestDef("passport_reward"), sizeSql = latestDef("passport_size");
  const okList = [...(okSql.match(/p_id in \(([\s\S]*?)\)/)?.[1] ?? "").matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
  for (const st of pp.stamps) if (!okList.includes(st.id)) { bad++; console.error(`passport ${st.id}: stamp missing in SQL`); }
  if (okList.length !== pp.stamps.length) { bad++; console.error(`passport: ${okList.length} stamps in SQL, ${pp.stamps.length} in JSON`); }
  for (const r of pp.rewards) if (!rewardSql.includes(`when ${r.at} then ${r.aed}`)) { bad++; console.error(`passport reward at ${r.at}: differs from SQL`); }
  const top = Math.max(...pp.rewards.map((r) => r.at));
  if (top !== pp.stamps.length || !sizeSql.includes(`select ${pp.stamps.length} `)) { bad++; console.error("passport: size differs (last reward, stamps, passport_size)"); }
}

// Engagement config (src/data/engagement/engagement.json vs the newest copy in app_settings 'engagement').
{
  const MARK = "$" + "eng" + "$";
  const file = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()
    .filter((f) => readFileSync(`supabase/migrations/${f}`, "utf8").includes(`('engagement', ${MARK}`)).pop();
  const text = file ? readFileSync(`supabase/migrations/${file}`, "utf8") : "";
  const copy = text.slice(text.indexOf(`('engagement', ${MARK}`) + 15 + MARK.length, text.lastIndexOf(`${MARK}::jsonb`));
  const want = JSON.stringify(JSON.parse(readFileSync("src/data/engagement/engagement.json", "utf8")));
  if (copy !== want) { bad++; console.error(`engagement: src/data/engagement/engagement.json differs from ${file ?? "any migration"} (run node scripts/engagement-sql.mjs into a new migration)`); }
}

// Expensive cities (src/data/economy/cost-of-living.json): the price multiplier, the bills, and every server
// purchase applying the multiplier.
{
  const col = JSON.parse(readFileSync("src/data/economy/cost-of-living.json", "utf8"));
  if (!latestDef("price_x").includes(`select ${col.priceX} $$`)) { bad++; console.error("cost of living: priceX differs from price_x()"); }
  const bills = { ...col.bills }; delete bills._note;
  const m = latestDef("bill_rule").match(/select '(\{.*?\})'::jsonb/)?.[1];
  if (!m || JSON.stringify(JSON.parse(m)) !== JSON.stringify(bills)) { bad++; console.error("cost of living: bills differ from bill_rule()"); }
  for (const fn of ["buy_car", "rent_car", "rent_car_fake", "book_hotel", "hotel_room_service", "book_hall", "book_flight", "book_family_trip", "buy_duty_free", "hire_nanny", "refuel", "blueprint_monthly"]) {
    const def = latestDef(fn), start = def.lastIndexOf(`function public.${fn}(`), next = def.indexOf("create or replace function", start + 1);
    if (!def.slice(start, next < 0 ? undefined : next).includes("price_x()")) { bad++; console.error(`cost of living: ${fn} doesn't apply price_x()`); }
  }
}

// What's new (src/data/updates.json): fits the limits admin_push_start() enforces, ids unique, links stay in the game.
{
  const { updates } = JSON.parse(readFileSync("src/data/updates.json", "utf8"));
  const def = latestDef("admin_push_start");
  if (!def.includes("length(p_title) > 80 or length(p_body) > 240")) { bad++; console.error("updates: admin_push_start() limits changed"); }
  const ids = new Set();
  for (const u of updates) {
    if (ids.has(u.id)) { bad++; console.error(`updates: ${u.id} twice`); }
    ids.add(u.id);
    if (!u.title || !u.body || u.title.length > 80 || u.body.length > 240) { bad++; console.error(`updates: ${u.id} title/body length`); }
    if (!u.url?.startsWith("/") || u.url.startsWith("//")) { bad++; console.error(`updates: ${u.id} url must be a page in the game`); }
  }
}

console.log(bad ? `${bad} mismatch(es)` : "Engagement, life, scam, venture, season, system-job, city-service, love, marathon, car, driving, parking, goals, missions, fun, decorator, penalty, arcade, maternity, hall, social reward, hotel, flight, visa, quick course, Abu Dhabi Passport, Autodrome prize, cost-of-living and update config match the database.");
process.exit(bad ? 1 : 0);
