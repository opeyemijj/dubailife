"use client";

// The phone in your hand: opens over the map (the phone button beside Profile, or "dubai:open-phone") with a
// home screen of apps. Apps stay inside the phone: the built-in ones as screens, the app's own pages in a
// frame (see Embed.tsx). Only what needs the whole screen leaves it: the map, games, driving, a Metro ride.

import { InlineTip } from "@/components/guide/Tips";
import { openHelp, searchHelp } from "@/lib/help";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, Loader2, Search, X } from "lucide-react";
import { ModalPortal } from "@/components/ui/modal-portal";
import { useCitizen } from "@/lib/citizenStore";
import { useUnreadTotal } from "@/lib/unread";
import { openDiscover } from "@/lib/discover";
import { GAMES } from "@/lib/games/registry";
import { dubaiTime, useNow } from "@/lib/dubaiClock";
import { gameAudio } from "@/utils/gameAudio";
import { useServices } from "@/lib/cityServices";
import { JobsApp } from "@/components/phone/JobsApp";
import { ClinicApp } from "@/components/phone/ClinicApp";
import { PoliceApp } from "@/components/phone/PoliceApp";
import { DeliveryApp } from "@/components/phone/DeliveryApp";
import { RideApp, type MetroTrip } from "@/components/phone/RideApp";
import { MetroJourney } from "@/components/transit/MetroJourney";
import { adjustBalance, updateCitizen } from "@/lib/citizenStore";
import { entranceOf } from "@/lib/city/geo";
import { NAVIGATE } from "@/components/layout/Embed";
import { HayatiApp } from "@/components/phone/HayatiApp";
import { CarsApp } from "@/components/phone/CarsApp";
import { DecorApp } from "@/components/phone/DecorApp";
import { InvitesApp } from "@/components/phone/InvitesApp";
import { myInvites } from "@/lib/invites";
import { SpacesApp } from "@/components/phone/SpacesApp";
import { useSpacesStore } from "@/lib/spaces";
import { useLove } from "@/lib/love";
import { APPS } from "@/lib/prices";
import { useScreenBusy } from "@/lib/popups";
import { isNewApp, loadPopularity, noteAppOpen } from "@/lib/phoneOrder";
import { feature, searchFeatures, sectionsOf, type Feature } from "@/lib/features";
import { goFeature } from "@/lib/featureGo";
import { placeHref, searchPlaces, searchPlayers } from "@/lib/globalSearch";

/** Opens the phone, on an app's screen if given. */
export const openPhone = (app?: Screen) => window.dispatchEvent(new CustomEvent("dubai:open-phone", { detail: app }));

/** Apps that open inside the phone (the rest open their page). */
type Screen = "home" | "spaces" | "games" | "jobs" | "clinic" | "court" | "food" | "grocery" | "rides" | "hayati" | "cars" | "decor" | "invites" | `store:${string}` | `page:${string}`;

/** The apps a link can open ("?open=<app>"). */
const LINKABLE: Screen[] = ["hayati", "clinic", "court", "decor", "invites", "jobs", "games", "cars", "spaces"];

interface App { id: string; name: string; icon: string; bg: string; href?: string; screen?: Screen; run?: () => void; badge?: number; isNew?: boolean }

export function PhoneOverlay() {
  const { citizen } = useCitizen();
  const router = useRouter();
  // Everyone's app use, ready before the phone opens (its order is set once, on opening).
  useEffect(() => { if (citizen?.id) void loadPopularity(); }, [citizen?.id]);
  const [open, setOpen] = useState<Screen | null>(null);
  const [metro, setMetro] = useState<MetroTrip | null>(null);
  // Open: popups that open by themselves wait until it's closed (lib/popups).
  useScreenBusy(!!open || !!metro);
  useEffect(() => {
    const show = (e: Event) => { gameAudio.sfx("open"); setOpen((e as CustomEvent<Screen | undefined>).detail ?? "home"); };
    // A page inside the phone asked to open somewhere in the city: put the phone away and go there.
    const out = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== NAVIGATE) return;
      setOpen(null);
      router.push(e.data.href);
    };
    // The walkthrough puts the phone away when it's done showing it.
    const hide = () => setOpen(null);
    // A notification's link can open an app on the phone: "/home?open=clinic" (tg_two_player_push). Read once
    // when the page loads, then taken out of the address.
    try {
      const u = new URL(window.location.href);
      const app = u.searchParams.get("open");
      if (app && LINKABLE.includes(app as Screen)) {
        setTimeout(() => setOpen(app as Screen), 0);
        u.searchParams.delete("open");
        window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
      }
    } catch { /* not a URL we can read */ }
    window.addEventListener("dubai:open-phone", show);
    window.addEventListener("dubai:close-phone", hide);
    window.addEventListener("message", out);
    return () => { window.removeEventListener("dubai:open-phone", show); window.removeEventListener("dubai:close-phone", hide); window.removeEventListener("message", out); };
  }, [router]);

  if (metro) {
    const arrive = () => {
      const at = entranceOf(metro.placeId);
      if (at) updateCitizen((c) => ({ ...c, location: { ...at, placeId: metro.placeId } }));
      setMetro(null);
      router.push(`/place/${metro.placeId}`);
    };
    return (
      <ModalPortal>
        <MetroJourney fromMap={metro.fromMap} toMap={metro.toMap} gold={metro.gold} look={citizen?.look} onPay={(fare) => adjustBalance(-fare)} onArrive={arrive} onCancel={() => setMetro(null)} />
      </ModalPortal>
    );
  }
  if (!open || !citizen?.id) return null;
  return <Phone key={open} me={citizen.id} start={open} onClose={() => setOpen(null)} onMetro={(t) => { setOpen(null); setMetro(t); }} />;
}

function Phone({ me, start, onClose, onMetro }: { me: string; start: Screen; onClose: () => void; onMetro: (t: MetroTrip) => void }) {
  const router = useRouter();
  const unread = useUnreadTotal(me);
  const services = useServices(me);
  const love = useLove(me);
  const loveBadge = love?.incoming.length ?? 0;
  const now = useNow();
  const t = now ? dubaiTime(now) : null;
  const [q, setQ] = useState("");
  const [screen, setScreen] = useState<Screen>(start);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const clinicBadge = (services?.illness ? 1 : 0) + (services?.patients.length ?? 0);
  const courtBadge = (services?.cases.filter((c) => c.status === "open").length ?? 0) + (services?.clients.filter((c) => c.status === "open" && c.defence === null).length ?? 0)
    + (services?.arrests.filter((a) => a.status === "review").length ?? 0);
  const { rooms: spaceRooms } = useSpacesStore();
  const liveSpacesBadge = spaceRooms.filter((r) => !r.scheduledFor).length;
  // Invites not answered yet.
  const [invitesBadge, setInvitesBadge] = useState(0);
  useEffect(() => {
    let live = true;
    void myInvites().then((r) => { if (live) setInvitesBadge(r.invited.filter((x) => x.status === "invited").length); });
    return () => { live = false; };
  }, []);
  const apps: App[] = useMemo(() => [
    // The apps people in Dubai open every day.
    { id: "spaces", name: "Spaces", icon: "🎙️", bg: "from-purple-600 to-slate-900", screen: "spaces", badge: liveSpacesBadge },
    { id: "food", name: APPS.delivery.app.name, icon: APPS.delivery.app.icon, bg: APPS.delivery.app.bg, screen: "food" },
    ...APPS.delivery.stores.filter((st) => st.home).map((st): App => ({ id: st.id, name: st.name, icon: st.icon, bg: st.bg, screen: `store:${st.id}` })),
    { id: "rides", name: APPS.rides.app.name, icon: APPS.rides.app.icon, bg: APPS.rides.app.bg, screen: "rides" },
    { id: "grocery", name: APPS.grocery.app.name, icon: APPS.grocery.app.icon, bg: APPS.grocery.app.bg, screen: "grocery" },
    { id: "police", name: "Dubai Police", icon: "🚓", bg: "from-blue-700 to-slate-900", screen: "court", badge: courtBadge },
    { id: "health", name: "Dubai Health", icon: "🩺", bg: "from-teal-400 to-cyan-700", screen: "clinic", badge: clinicBadge },
    { id: "hayati", name: "Family", icon: "👨‍👩‍👧", bg: "from-rose-400 to-pink-600", screen: "hayati", badge: loveBadge },
    { id: "cars", name: "My Car", icon: "🚗", bg: "from-slate-600 to-slate-900", screen: "cars" },
    { id: "invites", name: "Invites", icon: "🎉", bg: "from-fuchsia-500 to-violet-700", screen: "invites", badge: invitesBadge },
    { id: "messages", name: "Messages", icon: "💬", bg: "from-sky-400 to-blue-600", screen: "page:/phone", badge: unread },
    { id: "hotels", name: "Hotels", icon: "🏨", bg: "from-amber-400 to-yellow-700", href: "/hotels" },
    { id: "driving", name: "Driving", icon: "🚗", bg: "from-slate-500 to-slate-800", href: "/driving" },
    { id: "decor", name: "Decor", icon: "🧑‍🎨", bg: "from-emerald-400 to-teal-700", screen: "decor" },
    { id: "jobs", name: "Jobs", icon: "💼", bg: "from-emerald-400 to-emerald-700", screen: "jobs" },
    { id: "online", name: "Online now", icon: "🟢", bg: "from-emerald-400 to-emerald-700", href: "/top?tab=online" },
    { id: "people", name: "People", icon: "👥", bg: "from-violet-400 to-purple-700", screen: "page:/phone?tab=contacts" },
    { id: "places", name: "Places", icon: "📍", bg: "from-rose-400 to-red-600", run: () => openDiscover("places") },
    { id: "uni", name: "Academy", icon: "🎓", bg: "from-indigo-400 to-indigo-700", screen: "page:/academics" },
    { id: "business", name: "Business", icon: "🏪", bg: "from-fuchsia-400 to-pink-600", screen: "page:/business" },
    { id: "ventures", name: "Ventures", icon: "📈", bg: "from-teal-400 to-emerald-700", screen: "page:/ventures" },
    { id: "scams", name: "Scam Check", icon: "🛡️", bg: "from-red-400 to-rose-700", screen: "page:/scam-check" },
    { id: "alerts", name: "Alerts", icon: "🔔", bg: "from-rose-300 to-pink-600", screen: "page:/phone?tab=alerts" },
    { id: "guide", name: "Guide", icon: "🧭", bg: "from-sky-300 to-cyan-600", screen: "page:/guide" },
  ], [unread, clinicBadge, courtBadge, loveBadge, liveSpacesBadge, invitesBadge]);

  // The home screen: the registry's phone sections (src/lib/features.ts), always in the same places so you learn
  // where things are. The brand stores ride along after the food app.
  const home = () => { setScreen("home"); setQ(""); };
  // App screens are white, so the status bar and home bar turn dark on them.
  const light = screen !== "home" && screen !== "games";
  const byId = new Map<string, App>(apps.map((a) => [a.id, { ...a, name: feature(a.id)?.name ?? a.name, isNew: isNewApp(a.id) }]));
  const stores = APPS.delivery.stores.filter((st) => st.home).map((st) => st.id);
  const sections = sectionsOf("phone").map((sec) => ({
    title: sec.title,
    apps: sec.items.flatMap((f) => (f.id === "food" ? [f.id, ...stores] : [f.id])).map((id) => byId.get(id)).filter((a): a is App => !!a),
  }));
  // Search: apps and features anywhere in the game, places in every city, and players.
  const term = q.trim();
  const found = term ? searchFeatures(term) : [];
  const places = term ? searchPlaces(term) : [];
  const helps = term ? searchHelp(term) : [];
  const [players, setPlayers] = useState<string[]>([]);
  useEffect(() => {
    if (term.length < 2) return;
    let live = true;
    const t = setTimeout(() => void searchPlayers(term).then((r) => { if (live) setPlayers(r); }), 250);
    return () => { live = false; clearTimeout(t); };
  }, [term]);
  const shownPlayers = term.length < 2 ? [] : players;
  const openFeature = (f: Feature) => {
    gameAudio.playClickSound();
    const app = byId.get(f.id);
    if (app) { launch(app); return; }
    onClose();
    void goFeature(f.go, router.push);
  };
  const launch = (a: App) => {
    gameAudio.playClickSound();
    noteAppOpen(a.id);
    if (a.screen) { setScreen(a.screen); return; }
    if (a.run) { onClose(); a.run(); return; }
    onClose();
    if (a.href) router.push(a.href);
  };

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[170] flex items-center justify-center p-3 pt-[max(4.5rem,calc(env(safe-area-inset-top)+3.5rem))] pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="absolute inset-0 bg-slate-950/25" onClick={onClose} aria-hidden />
        <div role="dialog" aria-modal="true" aria-label="Your phone"
          className="relative w-[min(92vw,400px)] h-[min(100%,820px)] rounded-[48px] bg-slate-900 p-[10px] shadow-[0_30px_80px_rgba(0,0,0,0.5)] animate-[sheetUp_0.25s_ease-out]">
          {/* Close sits on the phone's own top-right corner, wherever the phone is on the screen. */}
          <button onClick={onClose} aria-label="Close phone" className="absolute -top-3 -right-2 z-20 h-10 pl-3 pr-4 rounded-full bg-white text-slate-900 font-bold shadow-xl flex items-center gap-1.5 active:scale-95">
            <X className="w-4 h-4" /> Close
          </button>
          <div className="relative w-full h-full rounded-[38px] overflow-hidden bg-gradient-to-b from-emerald-800 via-emerald-600 to-emerald-50 text-white flex flex-col">
            {/* Skyline at the foot of the wallpaper. */}
            <svg className="absolute bottom-0 inset-x-0 w-full h-28 text-emerald-900/25 pointer-events-none" viewBox="0 0 400 110" preserveAspectRatio="none" aria-hidden>
              <path fill="currentColor" d="M0 110V80h30V60h20v20h25V40h18v40h22V20l8-18 8 18v60h25V55h30v25h20V45h22v35h30V65h25v15h30V50h20v30h17v30z" />
            </svg>
            <div className={`relative z-10 flex items-center justify-between px-7 pt-4 pb-2 text-sm font-bold ${light ? "text-slate-900" : ""}`}>
              <span className="tabular-nums">{t ? `${t.clock}${t.ampm}` : ""}</span>
              <span className="absolute left-1/2 -translate-x-1/2 top-3 w-28 h-7 rounded-full bg-slate-950" aria-hidden />
              <span className="flex items-center gap-1.5">●●● 5G <span className="inline-block w-6 h-3 rounded-[3px] border-2 border-current relative"><span className="absolute inset-0.5 right-1 bg-current rounded-[1px]" /></span></span>
            </div>

            {/* The first time you open an app (new players): what it's for (src/data/guide/tips.json). */}
            <InlineTip app={screen} dark={screen === "home"} />
            {screen === "spaces" ? <SpacesApp onBack={home} onClosePhone={onClose} />
            : screen === "jobs" ? <JobsApp onBack={home} onClose={onClose} />
            : screen === "clinic" ? <ClinicApp onBack={home} />
            : screen === "court" ? <PoliceApp onBack={home} />
            : screen === "food" ? <DeliveryApp mode="food" onBack={home} />
            : screen === "grocery" ? <DeliveryApp mode="grocery" onBack={home} />
            : screen.startsWith("store:") ? <DeliveryApp mode="food" storeId={screen.slice(6)} onBack={home} />
            : screen === "rides" ? <RideApp onBack={home} onClose={onClose} onMetro={onMetro} />
            : screen.startsWith("page:") ? <PageApp path={screen.slice(5)} title={apps.find((a) => a.screen === screen)?.name ?? ""} onBack={home} />
            : screen === "hayati" ? <HayatiApp onBack={home} />
            : screen === "cars" ? <CarsApp onBack={home} onClose={onClose} />
            : screen === "decor" ? <DecorApp onBack={home} onClose={onClose} />
            : screen === "invites" ? <InvitesApp onBack={home} onClose={onClose} />
            : screen === "games" ? (
              <div className="relative flex-1 overflow-y-auto px-5 pb-10">
                <button onClick={home} className="flex items-center gap-1 font-bold text-white/90 mb-3"><ChevronLeft className="w-5 h-5" /> Home</button>
                <h2 className="text-3xl font-black mb-3">Games</h2>
                <div className="space-y-2">
                  {GAMES.map((g) => (
                    <button key={g.id} onClick={() => { onClose(); router.push(`/games/${g.id}`); }} className="w-full flex items-center gap-3 p-3 rounded-2xl bg-white/90 text-slate-900 text-left active:scale-[0.98]">
                      <span className="w-12 h-12 rounded-xl flex items-center justify-center text-2xl" style={{ background: g.bg }}>{g.icon}</span>
                      <span className="flex-1 min-w-0"><span className="block font-black">{g.name}</span><span className="block text-xs text-slate-500 truncate">{g.tagline}</span></span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="relative flex-1 overflow-y-auto overscroll-contain px-5 pb-10">
                <div className="pt-4">
                  <div className="text-7xl font-black tracking-tight tabular-nums leading-none">{t?.clock}</div>
                  <div className="text-lg text-white/90 mt-2">{t?.date} · Dubai</div>
                </div>
                {unread > 0 && (
                  <button onClick={() => setScreen("page:/phone")} className="mt-4 w-full flex items-center gap-3 p-3 pr-2 rounded-3xl bg-white text-slate-900 text-left shadow-lg">
                    <span className="w-11 h-11 rounded-full bg-sky-100 flex items-center justify-center text-xl">💬</span>
                    <span className="flex-1 font-bold leading-tight">{unread} unread message{unread > 1 ? "s" : ""}</span>
                    <span className="h-10 px-4 rounded-full bg-sky-500 text-white font-black flex items-center">Read ›</span>
                  </button>
                )}
                <label className="mt-4 flex items-center gap-2 h-12 px-4 rounded-full bg-white/25 backdrop-blur text-white">
                  <Search className="w-5 h-5 shrink-0" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search apps, places, people" className="flex-1 min-w-0 bg-transparent outline-none placeholder:text-white/80 text-base" />
                </label>
                {term ? (
                  <div className="mt-4 space-y-3">
                    {helps.length > 0 && <Results title="Help">{helps.map((h) => <Row key={h.id} icon={h.icon} title={h.title} sub="What to do, step by step" onClick={() => { gameAudio.playClickSound(); openHelp(h.id); }} />)}</Results>}
                    {found.length > 0 && <Results title="Apps & features">{found.slice(0, 8).map((f) => <Row key={f.id} icon={f.icon} title={f.name} sub={WHERE[f.home]} onClick={() => openFeature(f)} />)}</Results>}
                    {places.length > 0 && <Results title="Places">{places.map(({ place, city }) => <Row key={place.id} icon="📍" title={place.name} sub={city} onClick={() => { gameAudio.playClickSound(); onClose(); router.push(placeHref(place)); }} />)}</Results>}
                    {shownPlayers.length > 0 && <Results title="Players">{shownPlayers.map((u) => <Row key={u} icon="🙂" title={`@${u}`} sub="Profile" onClick={() => { gameAudio.playClickSound(); onClose(); router.push(`/u/${u}`); }} />)}</Results>}
                    {!found.length && !places.length && !shownPlayers.length && <p className="text-center text-white/90 font-bold mt-8">Nothing called “{term}”.</p>}
                  </div>
                ) : sections.map((sec) => (
                  <section key={sec.title} className="mt-5">
                    <h3 className="mb-2 text-xs font-black uppercase tracking-widest text-white/80">{sec.title}</h3>
                    <div className="grid grid-cols-4 gap-x-3 gap-y-4">
                      {sec.apps.map((a) => (
                        <button key={a.id} data-tour={`app-${a.id}`} onClick={() => launch(a)} className="flex flex-col items-center gap-1.5 active:scale-90 transition-transform">
                          <span className={`relative w-[62px] h-[62px] max-w-full aspect-square rounded-[18px] bg-gradient-to-br ${a.bg} flex items-center justify-center text-3xl shadow-[0_4px_10px_rgba(0,0,0,0.25)]`}>
                            {a.icon}
                            {a.badge ? <span className="absolute -top-1.5 -right-1.5 min-w-[22px] h-[22px] px-1 rounded-full bg-rose-500 text-white text-xs font-black flex items-center justify-center">{a.badge > 99 ? "99+" : a.badge}</span>
                              : a.isNew ? <span className="absolute -top-2 -right-2 px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">NEW</span> : null}
                          </span>
                          <span className="max-w-full px-1.5 rounded-md bg-slate-900/45 text-[12px] font-semibold leading-tight truncate">{a.name}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
            <div className={`absolute bottom-2 left-1/2 -translate-x-1/2 w-32 h-1.5 rounded-full z-10 ${light ? "bg-slate-800" : "bg-white/80"}`} aria-hidden />
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

/** The phone itself, for the development preview of the walkthrough (/dev/tour). */
export const DemoPhone = Phone;

/** One of the app's pages, inside the phone. */
function PageApp({ path, title, onBack }: { path: string; title: string; onBack: () => void }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className="absolute inset-0 bg-white flex flex-col pt-12">
      <div className="flex items-center gap-1 px-3 pb-2 text-slate-900">
        <button onClick={onBack} aria-label="Back" className="w-10 h-10 flex items-center justify-center text-sky-600"><ChevronLeft className="w-7 h-7" /></button>
        <h2 className="text-xl font-black truncate">{title}</h2>
      </div>
      <div className="relative flex-1">
        {!loaded && <div className="absolute inset-0 flex items-center justify-center text-slate-400"><Loader2 className="w-7 h-7 animate-spin" /></div>}
        <iframe src={path} title={title} onLoad={() => setLoaded(true)} className={`absolute inset-0 w-full h-full border-0 ${loaded ? "" : "opacity-0"}`} />
      </div>
    </div>
  );
}

const WHERE: Record<Feature["home"], string> = { nav: "Bottom bar", play: "Play", phone: "Phone", me: "Me (your photo)" };
function Results({ title, children }: { title: string; children: React.ReactNode }) {
  return <div><h3 className="mb-1.5 text-xs font-black uppercase tracking-widest text-white/80">{title}</h3><div className="rounded-3xl bg-white/90 text-slate-900 overflow-hidden divide-y divide-slate-100">{children}</div></div>;
}
function Row({ icon, title, sub, onClick }: { icon: string; title: string; sub: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="w-full flex items-center gap-3 px-3 py-2.5 text-left active:bg-slate-100">
      <span className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-xl shrink-0">{icon}</span>
      <span className="flex-1 min-w-0"><span className="block font-black truncate">{title}</span><span className="block text-xs text-slate-500">{sub}</span></span>
    </button>
  );
}
