// Every feature in Dubai Life, once: its one name, its icon, where it lives and the words people might search for.
// The rule for where things live:
//   nav   – the bottom bar: Home, Map, Play, Gram, Phone
//   play  – games and competitions (the Play tab, /play)
//   phone – services and apps you'd have on a real phone (in sections)
//   me    – your own things (the Me menu, behind your photo at the top)
// The Play tab, the Me menu, the phone's sections and search all read this list, so a feature can't turn up in two
// menus under two names. `go` says where it opens (src/lib/featureGo.ts): a page ("/wallet"), "phone:<app>",
// "life:<tab>", "discover:<tab>", "sheet:<id>", "invite:", "play:" or "help:<topic>".

import APPS from "@/data/phone/apps.json";

export type FeatureHome = "nav" | "play" | "phone" | "me";
export interface Feature { id: string; name: string; icon: string; home: FeatureHome; section?: string; go: string; keywords?: string[]; blurb?: string }

const food = APPS.delivery.app, rides = APPS.rides.app, grocery = APPS.grocery.app;

export const FEATURES: Feature[] = [
  // ---- the bottom bar
  { id: "home", name: "Home", icon: "🏠", home: "nav", go: "/home", keywords: ["house", "apartment", "villa", "furniture", "party", "sleep"] },
  { id: "map", name: "Map", icon: "🗺️", home: "nav", go: "/explore", keywords: ["city", "metro", "travel", "go to"] },
  { id: "play", name: "Play", icon: "🎮", home: "nav", go: "/play", keywords: ["games", "fun"] },
  { id: "gram", name: "Gram", icon: "📸", home: "nav", go: "/gram", keywords: ["posts", "photos", "feed", "city", "instagram"] },

  // ---- Play: 3D games
  { id: "karak", name: "Karak Rush", icon: "☕", home: "play", section: "3D games", go: "/cafe?play=1", keywords: ["cafe", "café", "tea", "serve", "customers"], blurb: "Run the café" },
  { id: "kfc", name: "KFC Kitchen", icon: "🍗", home: "play", section: "3D games", go: "/kitchen/kfc", keywords: ["cooking", "cook", "chef", "fried chicken", "kitchen", "restaurant", "serve", "fast food", "bucket"], blurb: "Fry and serve" },
  { id: "mcd", name: "McDonald's Kitchen", icon: "🍔", home: "play", section: "3D games", go: "/kitchen/mcd", keywords: ["cooking", "cook", "chef", "burger", "kitchen", "restaurant", "serve", "fast food", "grill", "mcdonalds"], blurb: "Grill and serve" },
  { id: "cafe", name: "Café puzzle", icon: "🧩", home: "play", section: "3D games", go: "/cafe", keywords: ["merge", "orders", "café", "cafe", "piggy"], blurb: "Merge and fill orders" },
  { id: "burj", name: "Build the Burj", icon: "🏗️", home: "play", section: "3D games", go: "/landmarks", keywords: ["landmarks", "crane", "tower", "stack", "build"], blurb: "Stack floors with the crane" },
  { id: "jam", name: "Traffic Jam", icon: "🚗", home: "play", section: "3D games", go: "/jam", keywords: ["cars", "puzzle", "levels", "traffic", "roadblock", "parking", "unblock"], blurb: "Clear the junction" },
  { id: "match", name: "Gold Souk Match", icon: "💎", home: "play", section: "3D games", go: "/match", keywords: ["match 3", "match-3", "gems", "jewels", "candy", "puzzle", "levels", "gold", "pearls"], blurb: "Match gold and gems" },
  { id: "dice", name: "Dice Board", icon: "🎲", home: "play", section: "3D games", go: "/dice", keywords: ["dice", "board game", "roll", "monopoly", "build", "landmarks", "cities"], blurb: "Roll round the city" },
  { id: "dune", name: "Dune Bash", icon: "🏜️", home: "play", section: "3D games", go: "/dune", keywords: ["desert", "dune", "drive", "safari", "hill climb", "buggy", "4x4", "levels"], blurb: "Drive the desert" },
  { id: "souk", name: "The Souk", icon: "🕌", home: "play", section: "3D games", go: "/souk", keywords: ["market", "haggle", "sell", "buy", "trade", "merchant", "lamps"], blurb: "Haggle and trade" },
  { id: "sky", name: "New Year Sky Show", icon: "🎆", home: "play", section: "3D games", go: "/newyear", keywords: ["fireworks", "new year", "countdown"], blurb: "Fireworks over the city" },
  { id: "arcade", name: "Arcade", icon: "🕹️", home: "play", section: "3D games", go: "/play#arcade", keywords: ["pool", "tetris", "puzzle", "mini games"], blurb: "Quick games" },
  // ---- Play: racing and sport
  { id: "car-race", name: "Car race", icon: "🏁", home: "play", section: "Racing & sport", go: "/autodrome", keywords: ["autodrome", "drive", "track"] },
  { id: "horse-race", name: "Horse race", icon: "🏇", home: "play", section: "Racing & sport", go: "/racing/horse", keywords: ["meydan", "bet"] },
  { id: "camel-race", name: "Camel race", icon: "🐪", home: "play", section: "Racing & sport", go: "/racing/camel", keywords: ["bet"] },
  { id: "bike-race", name: "Superbikes", icon: "🏍️", home: "play", section: "Racing & sport", go: "/racing/bike", keywords: ["motorbike", "race"] },
  { id: "marathon", name: "Marathon", icon: "🏅", home: "play", section: "Racing & sport", go: "/marathon", keywords: ["run", "friday"] },
  // ---- Play: compete
  { id: "quests", name: "Weekly quests", icon: "📋", home: "play", section: "Compete", go: "/store?tab=quests", keywords: ["missions", "rewards", "tasks"] },
  { id: "events", name: "Events", icon: "🎉", home: "play", section: "Compete", go: "/events", keywords: ["live", "boost", "national day"] },
  { id: "tournament", name: "Tournament", icon: "🏆", home: "play", section: "Compete", go: "/tournament", keywords: ["league", "weekend", "prizes"] },
  { id: "crews", name: "Crews", icon: "🛡️", home: "play", section: "Compete", go: "/crews", keywords: ["team", "clan", "group"] },
  { id: "top", name: "Top users", icon: "👑", home: "play", section: "Compete", go: "/top", keywords: ["richest", "leaderboard", "big givers", "follow"] },

  // ---- Phone: social
  { id: "messages", name: "Messages", icon: "💬", home: "phone", section: "Social", go: "phone:page:/phone", keywords: ["chat", "dm", "inbox"] },
  { id: "people", name: "People", icon: "👥", home: "phone", section: "Social", go: "phone:page:/phone?tab=contacts", keywords: ["friends", "contacts", "follow"] },
  { id: "online", name: "Online now", icon: "🟢", home: "phone", section: "Social", go: "/top?tab=online", keywords: ["chat", "available", "talk"] },
  { id: "spaces", name: "Spaces", icon: "🎙️", home: "phone", section: "Social", go: "phone:spaces", keywords: ["voice", "audio", "talk", "room"] },
  { id: "invites", name: "Invites", icon: "🎉", home: "phone", section: "Social", go: "phone:invites", keywords: ["party", "host", "guests"] },
  { id: "hayati", name: "Family", icon: "👨‍👩‍👧", home: "phone", section: "Social", go: "phone:hayati", keywords: ["hayati", "love", "date", "marry", "wedding", "wife", "husband", "baby", "kids"] },
  { id: "alerts", name: "Alerts", icon: "🔔", home: "phone", section: "Social", go: "phone:page:/phone?tab=alerts", keywords: ["notifications"] },
  // ---- Phone: services
  { id: "food", name: food.name, icon: food.icon, home: "phone", section: "Services", go: "phone:food", keywords: ["food", "order", "delivery", "hungry", "eat"] },
  { id: "grocery", name: grocery.name, icon: grocery.icon, home: "phone", section: "Services", go: "phone:grocery", keywords: ["groceries", "supermarket", "pantry"] },
  { id: "rides", name: rides.name, icon: rides.icon, home: "phone", section: "Services", go: "phone:rides", keywords: ["taxi", "metro", "ride", "travel"] },
  { id: "health", name: "Dubai Health", icon: "🩺", home: "phone", section: "Services", go: "phone:clinic", keywords: ["doctor", "ill", "sick", "hospital", "clinic"] },
  { id: "police", name: "Dubai Police", icon: "🚓", home: "phone", section: "Services", go: "phone:court", keywords: ["court", "lawyer", "arrest", "case"] },
  { id: "scams", name: "Scam Check", icon: "🛡️", home: "phone", section: "Services", go: "phone:page:/scam-check", keywords: ["fraud", "safety"] },
  // ---- Phone: money and work
  { id: "jobs", name: "Jobs", icon: "💼", home: "phone", section: "Money & work", go: "phone:jobs", keywords: ["work", "career", "salary", "earn"] },
  { id: "business", name: "Business", icon: "🏪", home: "phone", section: "Money & work", go: "phone:page:/business", keywords: ["shop", "company", "own"] },
  { id: "ventures", name: "Ventures", icon: "📈", home: "phone", section: "Money & work", go: "phone:page:/ventures", keywords: ["invest", "startup", "shares"] },
  { id: "uni", name: "Academy", icon: "🎓", home: "phone", section: "Money & work", go: "phone:page:/academics", keywords: ["university", "course", "study", "lessons", "learn"] },
  // ---- Phone: city
  { id: "places", name: "Places", icon: "📍", home: "phone", section: "City", go: "discover:places", keywords: ["visit", "landmarks", "go"] },
  { id: "hotels", name: "Hotels", icon: "🏨", home: "phone", section: "City", go: "/hotels", keywords: ["suite", "stay", "book"] },
  { id: "cars", name: "My Car", icon: "🚗", home: "phone", section: "City", go: "phone:cars", keywords: ["car", "garage", "park", "buy car"] },
  { id: "driving", name: "Driving Academy", icon: "🚦", home: "phone", section: "City", go: "/driving", keywords: ["licence", "license", "test"] },
  { id: "decor", name: "Decor", icon: "🧑‍🎨", home: "phone", section: "City", go: "phone:decor", keywords: ["decorate", "interior", "designer"] },
  { id: "guide", name: "City guide", icon: "🧭", home: "phone", section: "City", go: "phone:page:/guide", keywords: ["help", "visit", "dubai"] },

  // ---- Me
  { id: "profile", name: "Profile", icon: "🙂", home: "me", go: "life:profile", keywords: ["visa", "budget", "league", "me", "account"] },
  { id: "wallet", name: "Wallet", icon: "💳", home: "me", go: "/wallet", keywords: ["money", "aed", "balance", "bank", "add money"] },
  { id: "store", name: "Store", icon: "🛍️", home: "me", go: "/store", keywords: ["shop", "buy", "frames", "tags", "emotes", "cosmetics"] },
  { id: "goals", name: "Goals", icon: "🎯", home: "me", go: "/goals", keywords: ["missions", "daily", "vault"] },
  { id: "trip", name: "Your trip", icon: "🧳", home: "me", go: "/lets-go", keywords: ["tourist", "visit", "holiday", "hotel", "shopping", "yacht", "party", "visa", "let's go"], blurb: "A visitor's Dubai" },
  { id: "todo", name: "To do", icon: "✅", home: "me", go: "discover:do", keywords: ["things to do", "activities", "ideas"] },
  { id: "skills", name: "Skills", icon: "⭐", home: "me", go: "life:skills", keywords: ["level", "xp"] },
  { id: "album", name: "Album", icon: "📖", home: "me", go: "/album", keywords: ["stickers", "collection", "cards"] },
  { id: "invite", name: "Invite friends", icon: "➕", home: "me", go: "invite:", keywords: ["whatsapp", "share", "refer", "draw", "big missions"] },
  { id: "news", name: "What's new", icon: "✨", home: "me", go: "sheet:whats-new", keywords: ["updates", "news"] },
  { id: "ideas", name: "Suggest an idea", icon: "💡", home: "me", go: "sheet:suggest", keywords: ["feedback", "bug", "report"] },
  { id: "help", name: "Help", icon: "🆘", home: "me", go: "help:", keywords: ["help", "what do i do", "stuck", "arrested", "impound", "lost", "confused", "tips"] },
  { id: "wiki", name: "How to play", icon: "📚", home: "me", go: "/wiki", keywords: ["help", "faq", "rules"] },
];

export const featuresIn = (home: FeatureHome) => FEATURES.filter((f) => f.home === home);
export const sectionsOf = (home: FeatureHome) => {
  const out: Array<{ title: string; items: Feature[] }> = [];
  for (const f of featuresIn(home)) {
    const s = out.find((x) => x.title === (f.section ?? ""));
    if (s) s.items.push(f); else out.push({ title: f.section ?? "", items: [f] });
  }
  return out;
};
export const feature = (id: string) => FEATURES.find((f) => f.id === id) ?? null;

/** Features matching what someone typed: by name first, then by the words they might use. */
export function searchFeatures(q: string): Feature[] {
  const t = q.trim().toLowerCase();
  if (!t) return [];
  const byName = FEATURES.filter((f) => f.name.toLowerCase().includes(t));
  const byWord = FEATURES.filter((f) => !byName.includes(f) && (f.keywords ?? []).some((k) => k.includes(t) || t.split(/\s+/).includes(k)));
  return [...byName, ...byWord];
}
