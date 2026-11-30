// Prints the SQL that copies src/data/engagement/engagement.json into app_settings 'engagement', where the
// engagement functions read it. Paste the output into the migration that changes the config:
//   node scripts/engagement-sql.mjs
import { readFileSync } from "node:fs";

const MARK = "$" + "eng" + "$";
const json = JSON.stringify(JSON.parse(readFileSync("src/data/engagement/engagement.json", "utf8")));
if (json.includes(MARK)) throw new Error("config contains the quote marker");
console.log(`insert into public.app_settings (key, value) values ('engagement', ${MARK}${json}${MARK}::jsonb)
on conflict (key) do update set value = excluded.value;`);
