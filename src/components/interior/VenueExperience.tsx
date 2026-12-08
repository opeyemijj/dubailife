"use client";
import { EmoteButton, emoteFx } from "@/components/engagement/EmoteWheel";
import { ProfileLink } from "@/components/social/ProfileLink";

// Inside a venue: the 3D room plus everything you can do there — browse each station, inspect and
// compare products, try accessories on, buy (with confirmation), talk to staff, apply for a job,
// work shifts and join activities.

import { openPhone } from "@/components/layout/PhoneOverlay";
import { useUnreadTotal } from "@/lib/unread";
import { usePhoneButtonHere } from "@/lib/phoneButtons";
import { MoveStick } from "@/components/street/StreetWorld";
import { isDirty } from "@/components/avatar/Flies";
import { InviteHere } from "@/components/invite/InviteHere";
import { useCleanScreen } from "@/lib/cleanScreen";
import { askText, liveRequestStatus, LIVE_REQUEST_MINUTES, sendLiveRequest, takeLiveRequests } from "@/lib/liveRequests";
import { AWAY_EVENT } from "@/lib/idle";
import { openPartySheet } from "@/components/invite/PartySheetHost";
import { useServices } from "@/lib/cityServices";
import type { EventKind } from "@/lib/invites";
import { BELOW_SPACE_TOP, ClubRadioPill, PartyBanner, useClubRadio, usePartyHere } from "@/components/invite/PartyHere";
import { PartyDecor } from "@/components/invite/PartyDecor";
import { PartyActions } from "@/components/invite/PartyActions";
import { FloatMenu, tapThenClose, ViewCycle } from "@/components/layout/SideBar";
import { SnapButton } from "@/components/social/SnapButton";
import { SailJourney } from "@/components/yacht/SailJourney";
import { PartyHostesses, drinkInHand, usePartyDrink, type HostessRun } from "@/components/invite/PartyHostess";
import { partyMood } from "@/lib/invites";
import { askForPush } from "@/lib/push/engage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { openArcade } from "@/components/arcade/launcher";
import { HALL_EVENT } from "@/lib/halls";
import type { ArcadeGameId } from "@/lib/arcade";
import { useRouter } from "next/navigation";
import { ArrowLeft, Briefcase, Eye, EyeOff, Check, HelpCircle, LogOut, Megaphone, MessageCircle, MessagesSquare, Search, Share2, Shirt, ShoppingBag, Sparkles, Users, X } from "lucide-react";
import { broadcastCityPulse } from "@/lib/presence";
import type { Place, Product, StationKind, Venue } from "@/lib/city/types";
import { adjustBalance, boostNeed, updateCitizen, useCitizen, type InventoryItem } from "@/lib/citizenStore";
import { funKindOf, isStaycation, logFun } from "@/lib/fun";
import { gainSkill, lifeEvent } from "@/lib/life";
import type { AvatarAnimation } from "@/components/avatar/CitizenAvatar";
import { gameAudio } from "@/utils/gameAudio";
import { InteriorScene, type CarryingState, type DeliveryDef, type VipTableReservation, type WalkTarget } from "./InteriorScene";
import { VenueAbout, VenueLoadingCard } from "./VenueOwnerLayer";
import { VenueWallAdModal } from "./VenueWallAdModal";
import { VenueGuideModal } from "./VenueGuideModal";
import { ClothingStoreModal } from "@/components/commerce/ClothingStoreModal";
import { countVisit, useVenuePublic, venueKey, withOwnerContent } from "@/lib/venueContent";
import { befriend, broadcastRoomEvent, sendMoney, useRoom, type Peer, type Received } from "@/lib/room";
import { PeerPanel, type SocialContext } from "@/components/social/PeerPanel";
import { CelebrityBoxingModal, type BoxingOpponent } from "@/components/games/CelebrityBoxingModal";
import type { AvatarLookProps } from "@/components/avatar/roster";
import { SocialFeed } from "@/components/social/SocialFeed";
import { HandHeldProp, serveKindOf, type ServeKind, type ServedDef } from "./served";
import { SceneLoadingOverlay } from "@/components/GameLoadingScreen";
import { useLocalsInRoom } from "./localsInRoom";
import { claimGift, elsewhere, GIFT_AMOUNT, giftStatus, greeting, chatLine, inviteLine, rememberHop, takeHop, type Gathering, type GiftStatus, type Local } from "@/lib/locals";
import { approachPoint, buildPlan, seatsAt, servingSpot, toRoom, type StationDef } from "./layouts";
import { acquirePurchaseLock, releasePurchaseLock } from "@/lib/commerce";
import type { WallPanelId } from "@/lib/venueAds";
import { ActivityExperienceOverlay, detectActivityCategory, type ActivityCategory } from "./ActivityExperienceOverlay";
import type { Activity3DFX } from "./InteriorScene";
import { rideFor, type RideDef } from "@/lib/city/rides";
import { trackFor } from "./rides/tracks";
import { resetRideIO, type RideResult } from "./rides/rideIO";
import { SandCastle } from "./scenery";
import type { ActiveRide } from "./rides/RideRig";
import { CITIES, cityOfPlace } from "@/lib/city/cities";
import { collectStamp, stampLine } from "@/lib/city/abuDhabi/passport";

// The ride controls load with the ride, not with every venue.
const RideHUD = dynamic(() => import("./rides/RideHUD").then((m) => m.RideHUD), { ssr: false });

const SHIFT_COOLDOWN_MS = 10 * 60 * 1000;
const aed = (n: number) => (n === 0 ? "Free" : `AED ${n.toLocaleString()}`);

type Panel =
  | { kind: "station"; station: StationDef }
  | { kind: "product"; product: Product; compareWith?: Product }
  | { kind: "confirm"; product: Product }
  | { kind: "staff" }
  | { kind: "activities" }
  | { kind: "search" }
  | { kind: "interview"; step: number; score: number }
  | { kind: "shift"; step: number; correct: number }
  | { kind: "bag" }
  /** The menu, brought to my table: order without getting up. */
  | { kind: "tableMenu" }
  | { kind: "peer"; userId: string; startIn?: "menu" | "chat" }
  | { kind: "local"; id: string }
  | null;

/** Something a Local offers without being asked: a gift, or to come along to another venue. */
/** Invitations to go somewhere else wait this long after you arrive: don't pull players out of where they just went. */
const INVITE_AFTER_MS = 5 * 60_000;

type Offer = { local: Local; kind: "welcome" | "daily" } | { local: Local; kind: "invite"; to: Gathering; here: boolean };

const ANCHORS: StationKind[] = ["till", "reception", "menu", "counter", "bar", "tickets"];
/** Bottle-service hosts: the roster's two party looks. */
const HOSTS = ["Female_Party_01", "Female_Party_02"];
/** Drink colours by product, so an espresso martini doesn't look like a cosmopolitan. */
const TINT: Record<string, string> = { "espresso-martini": "#3b2416", "mocktail-club": "#a3e635", cocktail: "#f472b6", soft: "#dc2626", mocktail: "#fb923c" };
const SPARKLE_SECONDS = 14;
const BUBBLE_MS = 6000;
/** A fresh id for something bought or served. */
const uniqueId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function VenueExperience({ place, venue: baseVenue }: { place: Place; venue: Venue }) {
  // The venue as its verified owner has set it up (their items, description), if they have.
  const key = venueKey(place.id, baseVenue.id);
  const pub = useVenuePublic(key);
  const venue = useMemo(() => withOwnerContent(baseVenue, pub?.content), [baseVenue, pub?.content]);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [wallAdOpen, setWallAdOpen] = useState(false);
  const [selectedAdPanel, setSelectedAdPanel] = useState<WallPanelId>("panel_main");
  const [guideOpen, setGuideOpen] = useState(false);
  // Over-the-shoulder camera in the room, or the overview.
  // Above (the whole room), inside (over the shoulder) or eye (first person, drag to look around).
  const [cam, setCam] = useState<"above" | "inside" | "eye" | "boat" | "drone">("above");
  const inside = cam === "inside" || cam === "eye";
  // The 🎉 Party items, floating by the bar; sailing the yacht yourself.
  const [partyOpen, setPartyOpen] = useState(false);
  // Party drinks: the waitress runs (with a sparkler) and the drink I'm handed.
  const [hostessRuns, setHostessRuns] = useState<HostessRun[]>([]);
  const serveDrinks = (id: string, name: string, to: [number, number]) => setHostessRuns((r) => [...r, { id: `${id}-${Date.now()}`, name, to, who: id }].slice(-6));
  const [partyDrink, handPartyDrink] = usePartyDrink();
  const [sailing, setSailing] = useState(false);
  const [clothingStoreOpen, setClothingStoreOpen] = useState(false);
  const [activeConsumption, setActiveConsumption] = useState<{ kind: "drink" | "eat"; propKind: ServeKind; tint?: string } | null>(null);
  const [vipReservations, setVipReservations] = useState<VipTableReservation[]>([]);
  const [vipCelebration, setVipCelebration] = useState<{ username: string; mine: boolean } | null>(null);
  const [peerConsumptions, setPeerConsumptions] = useState<Record<string, { action: "drink" | "eat"; prop: string; tint?: string }>>({});
  const [peerSpraying, setPeerSpraying] = useState<Record<string, boolean>>({});
  const [activeActivity, setActiveActivity] = useState<NonNullable<Venue["activities"]>[number] | null>(null);
  const [activityFX, setActivityFX] = useState<Activity3DFX>({ active: false, type: "dance", combo: 0, burstKey: 0 });
  const [incomingBoxingChallenge, setIncomingBoxingChallenge] = useState<{
    challengerId: string;
    challengerUsername: string;
    challengerName: string;
    purse: number;
    challengerLook?: AvatarLookProps;
  } | null>(null);
  const [boxingOpponent, setBoxingOpponent] = useState<BoxingOpponent | null>(null);
  const [boxingPurse, setBoxingPurse] = useState(2500);
  const [boxingModalOpen, setBoxingModalOpen] = useState(false);

  // The venue guide opens by itself once: the first time a player walks into any venue. After that it's
  // behind the guide button.
  useEffect(() => {
    let seen = false;
    try {
      seen = localStorage.getItem("venue_guide_seen") === "true" || Object.keys(localStorage).some((k) => k.startsWith("venue_guide_seen_"));
    } catch {}
    if (!seen) {
      const timer = setTimeout(() => setGuideOpen(true), 1200);
      return () => clearTimeout(timer);
    }
  }, [venue.layout]);

  useEffect(() => { countVisit(key); }, [key]);
  const router = useRouter();
  const { citizen } = useCitizen();

  // Auto-expire incoming boxing challenge if not answered within 15 seconds
  useEffect(() => {
    if (!incomingBoxingChallenge) return;
    const timer = setTimeout(() => {
      broadcastRoomEvent({
        type: "boxing_decline",
        challengerId: incomingBoxingChallenge.challengerId,
        challengerUsername: incomingBoxingChallenge.challengerUsername,
        opponentId: citizen?.id ?? citizen?.username ?? "opponent",
        opponentUsername: citizen?.username ?? "Opponent",
      });
      setIncomingBoxingChallenge(null);
    }, 15000);
    return () => clearTimeout(timer);
  }, [incomingBoxingChallenge, citizen?.id, citizen?.username]);
  // Going into a beach, club, waterpark, restaurant (brunch), attraction or hotel counts for Life & Fun goals.
  useEffect(() => {
    const kind = funKindOf(place, venue);
    if (kind && citizen?.id) logFun(kind, place.id, venue.id);
  }, [place, venue, citizen?.id]);
  const plan = useMemo(() => buildPlan(venue), [venue]);
  // A party on here: decorations, a banner, its Space, and checking in as a guest. A club already has its own drinks,
  // dance floor and lights, so a party there brings no party actions or lights out.
  const clubParty = venue.layout === "club";
  const party = usePartyHere(`/place/${place.id}/${venue.id}`, true);
  // Every venue plays the Afrobeats radio (the same as a house party). When a party is on, the party plays it
  // instead, so there's only ever one.
  useClubRadio(!party);
  // The party you can throw here: a club night at a club, a pool party at a pool or beach club, dinner at a restaurant.
  // Club promoters can put on an event at any venue.
  const isPromoter = useServices(citizen?.id)?.service === "promoter";
  const partyKind: EventKind | null = venue.layout === "club" || venue.layout === "yacht" ? "club_night" : venue.feature === "pool" && venue.layout !== "waterpark" ? "pool_party" : venue.layout === "dining" ? "dinner" : null;
  const [lightsSet, setLightsSet] = useState<boolean | null>(null);
  // Clean screen: everything over the venue hidden (the floating Space bar too) for the whole view.
  const [clean, setClean] = useState(false);
  useCleanScreen(clean);

  const [walkTo, setWalkTo] = useState<WalkTarget | null>(null);
  const [, setPending] = useState<{ key: number; open: () => void } | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [activeStation, setActiveStation] = useState<string | null>(null);
  const [playerAnimation, setPlayerAnimation] = useState<AvatarAnimation>("idle");
  const [tryOn, setTryOn] = useState<Product | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [rewarded, setRewarded] = useState<Set<string>>(new Set());
  // What's been served this visit, and bottle service on its way.
  const [served, setServed] = useState<ServedDef[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryDef[]>([]);
  // My seat, when sitting at a table or booth.
  const [mySeat, setMySeat] = useState<{ table: string; index: number } | null>(null);
  const myTable = mySeat?.table ?? null;
  const [seatLift, setSeatLift] = useState(0);
  const servedAt = useRef(new Map<string, number>());
  const bottleSpots = useRef(new Map<string, Array<[number, number, number]>>());

  const say = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 3200);
  };
  // The Abu Dhabi Passport: a landmark's signature thing, done here, stamps it (lib/city/abuDhabi/passport).
  const passportStamp = (done: { activity?: string; product?: string }) => {
    void collectStamp(place.id, done).then((r) => {
      if (!r?.isNew) return;
      if (r.reward) gameAudio.playCoinSound();
      say(stampLine(r));
    });
  };

  // Products sold at a station. The first pay point also sells anything without a station of its own.
  const stationKinds = useMemo(() => new Set(plan.stations.map((s) => s.kind)), [plan]);
  const anchorId = plan.stations.find((s) => ANCHORS.includes(s.kind))?.id;
  const productsAt = (s: StationDef) =>
    venue.products.filter((p) => p.station === s.kind || (s.id === anchorId && !stationKinds.has(p.station)));
  // Sitting at a table or booth (got there and sat down, not just on the way).
  const seated = !!mySeat && playerAnimation === "sit";
  /** Food and drink that can be brought to a table (not services, things to wear or take home). */
  const orderable = (p: Product) => !p.service && !p.wearable && (!!serveKindOf(p) || p.consumable?.need === "hunger");
  const tableMenu = useMemo(() => venue.products.filter(orderable), [venue.products]);
  const activitiesAt = (s: StationDef) =>
    (venue.activities ?? []).filter((a) =>
      s.rides ? !!a.ride && s.rides.includes(a.ride)
        // Rides have their own stations where the venue has them.
        : (a.animation === "dance" ? "dancefloor" : a.animation === "sit" ? "booth" : "exhibit") === s.kind && !(a.ride && plan.stations.some((x) => x.rides?.includes(a.ride!))));

  // ---------------------------------------------------------------- rides (slides, swimming…) in 3D
  const [ride, setRide] = useState<ActiveRide | null>(null);
  const [rideResult, setRideResult] = useState<{ result: RideResult; isBest: boolean; reward: string | null } | null>(null);
  const [placeAt, setPlaceAt] = useState<{ point: [number, number]; key: number } | null>(null);
  // Sandcastles built this visit stay on the beach.
  const rideAt = useRef<StationDef | undefined>(undefined);
  const [castles, setCastles] = useState<Array<{ at: [number, number]; stage: number }>>([]);
  const beginRide = (def: RideDef, a: NonNullable<Venue["activities"]>[number], at?: StationDef) => {
    const track = trackFor(venue, def, at);
    rideAt.current = at;
    if (!track) return false;
    setPanel(null);
    setRideResult(null);
    // Space drives the ride, so no page button may keep focus (it would be pressed too).
    (document.activeElement as HTMLElement | null)?.blur?.();
    walkThen(track.approach, () => {
      resetRideIO();
      // A meal is ordered from what's on the menu here (food and drinks, not services or bottles).
      const menu = def.kind === "meal" ? venue.products.filter((p) => { const k = serveKindOf(p); return k && k !== "bottle"; })
        // Shop games use what the shop sells.
        : ["trolley", "jewelguess"].includes(def.kind) ? venue.products : undefined;
      setRide({ ride: def, track, key: Date.now(), start: track.approach, menu });
      say(`${a.icon} ${def.label}`);
    });
    return true;
  };
  const onRideEnd = (r: RideResult) => {
    if (!ride) return;
    const def = ride.ride;
    const activity = (venue.activities ?? []).find((x) => x.ride === def.id);
    setPlaceAt({ point: ride.track.exit, key: Date.now() });
    // Paid once per visit, like other venue activities; the need boost every time.
    let reward: string | null = null;
    if (activity?.reward && !rewarded.has(activity.id)) {
      adjustBalance(activity.reward);
      setRewarded(new Set(rewarded).add(activity.id));
      reward = `+AED ${activity.reward}`;
    }
    if (def.need) { boostNeed(def.need.kind, def.need.amount); reward = `${reward ? `${reward} · ` : ""}${def.need.kind} +${def.need.amount}`; }
    // A meal's bill, and the food and drink feeding the citizen.
    if (r.charge) { adjustBalance(-r.charge); reward = `${reward ? `${reward} · ` : ""}bill −AED ${r.charge}`; }
    for (const id of r.ate ?? []) { const p = venue.products.find((x) => x.id === id); if (p?.consumable) boostNeed(p.consumable.need, p.consumable.amount); }
    if (r.ate?.length) lifeEvent("meal");
    if (["swim", "flowrider"].includes(def.kind)) { lifeEvent("workout"); gainSkill("fitness", 20); } else gainSkill("culture", 10);
    if (activity) passportStamp({ activity: activity.id });
    // Personal bests live in this browser (a convenience; nothing depends on them).
    let isBest = false;
    if (r.best) {
      try {
        const k = `ride_best:${def.id}`;
        const prev = Number(localStorage.getItem(k));
        isBest = !localStorage.getItem(k) || (r.best.lowerIsBetter ? r.best.value < prev : r.best.value > prev);
        if (isBest) localStorage.setItem(k, String(r.best.value));
      } catch {}
    }
    const castle = r.keep?.castle;
    if (castle) setCastles((list) => [...list.filter((x) => x.at[0] !== castle.at[0] || x.at[1] !== castle.at[1]), castle]);
    gameAudio.playCoinSound();
    setRideResult({ result: r, isBest, reward });
  };
  const closeRide = () => { setRide(null); setRideResult(null); setPlayerAnimation("idle"); };

  // Accessories the citizen is wearing, plus anything being tried on.
  const inventory = useMemo(() => citizen?.inventory ?? [], [citizen?.inventory]);
  const worn = useMemo(() => {
    const ids = new Set(citizen?.worn ?? []);
    const kinds = inventory.filter((i) => ids.has(i.uid) && i.wearable).map((i) => i.wearable!);
    if (tryOn?.wearable) return [...kinds.filter((k) => k !== tryOn.wearable), tryOn.wearable];
    return kinds;
  }, [citizen?.worn, inventory, tryOn]);

  const walkThen = useCallback((point: [number, number], open: () => void, face?: number, anim?: AvatarAnimation) => {
    const key = Date.now();
    setPlayerAnimation("idle");
    setWalkTo({ point, key, face, anim });
    setPending({ key, open });
  }, []);

  const onArrive = useCallback((key: number) => {
    setPending((p) => {
      if (p && p.key === key) p.open();
      return null;
    });
  }, []);

  const openStation = (s: StationDef) => {
    gameAudio.playClickSound();
    // Sitting at a table: the menu comes to you (no getting up to walk to the counter).
    if (seated && tableMenu.length && (s.id === mySeat?.table || (["menu", "bar", "counter", "till"].includes(s.kind) && productsAt(s).some(orderable)))) {
      setPanel({ kind: "tableMenu" });
      return;
    }
    setActiveStation(s.id);
    setPanel(null);
    const pt = approachPoint(s, 0.85);
    if (inside) {
      if (s.kind === "fitting" || (venue.layout === "boutique" && s.kind === "rack")) {
        setClothingStoreOpen(true);
      } else {
        setPanel({ kind: "station", station: s });
      }
      setWalkTo({ point: pt, key: Date.now() });
      return;
    }
    if (s.kind === "fitting" || (venue.layout === "boutique" && s.kind === "rack")) {
      walkThen(pt, () => setClothingStoreOpen(true));
      return;
    }
    walkThen(pt, () => setPanel({ kind: "station", station: s }));
  };

  const openStaff = () => {
    gameAudio.playClickSound();
    const [x, z] = plan.staff.position;
    const r = plan.staff.rotation;
    const pt: [number, number] = [x + Math.sin(r) * 1.9, z + Math.cos(r) * 1.9];
    if (inside) {
      setNow(Date.now());
      setPanel({ kind: "staff" });
      setWalkTo({ point: pt, key: Date.now() });
      return;
    }
    walkThen(pt, () => { setNow(Date.now()); setPanel({ kind: "staff" }); });
  };

  // ---------------------------------------------------------------- serving

  /** A seat at this table nobody else is in (keeps mine if I'm already there). */
  const freeSeat = (table: StationDef): number | null => {
    if (mySeat?.table === table.id) return mySeat.index;
    const seats = seatsAt(venue, table);
    const taken = (i: number) => {
      const [x, , z] = toRoom(table, [seats[i].local[0], 0, seats[i].local[1]]);
      return peersRef.current.some((p) => Math.hypot(p.x - x, p.z - z) < 0.45);
    };
    const i = seats.findIndex((_, n) => !taken(n));
    return i >= 0 ? i : null;
  };

  /** Walks to a free seat at a table or booth and sits. Returns the seat, or null if it's full. */
  const sitAt = (table: StationDef, opts: { then?: () => void } = {}): number | null => {
    const index = freeSeat(table);
    if (index === null) { say("That table is full."); return null; }
    const seat = seatsAt(venue, table)[index];
    setMySeat({ table: table.id, index });
    const [x, , z] = toRoom(table, [seat.local[0], 0, seat.local[1]]);
    walkThen([x, z], () => { setSeatLift(seat.lift); setPlayerAnimation("sit"); opts.then?.(); }, seat.facing);
    return index;
  };

  /** Opens the menu at my table (for someone already seated): what's ordered is brought to my seat. */
  const openMenu = () => {
    if (tableMenu.length) setPanel({ kind: "tableMenu" });
  };

  // ---------------------------------------------------------------- bottle service (seen by everyone)

  const [baller, setBaller] = useState<{ name: string; mine: boolean } | null>(null);
  const ownDeliveries = useRef(new Set<string>());

  /** Hosts carry sparkling bottles from the bar to a booth, with a banner naming who ordered. */
  const startBottleService = (station: StationDef, id: string, buyer: { username: string; mine: boolean }) => {
    const bar = plan.stations.find((s) => s.kind === "bar");
    const from = bar ? approachPoint(bar, 1.1) : plan.entrance;
    bottleSpots.current.set(id, HOSTS.map(() => nextSpot(station)));
    if (buyer.mine) ownDeliveries.current.add(id);
    setDeliveries((d) => [...d, {
      id,
      from,
      hosts: HOSTS.map((preset, i) => {
        const [x, , z] = toRoom(station, [i === 0 ? -0.42 : 0.42, 0, 1.75]);
        return { preset, stand: [x, z], face: station.rotation + Math.PI };
      }),
    }]);
    setBaller({ name: buyer.username, mine: buyer.mine });
    setVipCelebration({ username: buyer.username, mine: buyer.mine });
    setTimeout(() => setVipCelebration((b) => (b?.username === buyer.username ? null : b)), 10000);
    setTimeout(() => setBaller((b) => (b?.name === buyer.username ? null : b)), 9000);
    // Transition to persistent VIP Table reservation marker (Item 7)
    setVipReservations((prev) => [
      ...prev.filter((r) => r.tableId !== station.id),
      { tableId: station.id, username: buyer.username },
    ]);
  };

  /** The next free spot on a station's surface (at a table: in front of that seat), in room coordinates. */
  const nextSpot = (s: StationDef, seatIndex = 0) => {
    const key = `${s.id}:${seatIndex}`;
    const n = servedAt.current.get(key) ?? 0;
    servedAt.current.set(key, n + 1);
    return toRoom(s, servingSpot(venue, s, n, seatIndex));
  };

  /** Shows something served, here and for everyone else in the venue. */
  const placeServed = (def: ServedDef) => {
    setServed((list) => (list.some((x) => x.id === def.id) ? list : [...list, def].slice(-24)));
    emitRef.current?.({ type: "served", item: def });
  };

  /**
   * Puts what was bought where it belongs: drinks on the bar in front of you; food ordered at a
   * counter in a restaurant or café goes to your table; bottle service is brought to your booth.
   */
  const serve = (product: Product, kind: ServeKind) => {
    const here = plan.stations.find((s) => s.id === activeStation) 
      ?? plan.stations.find((s) => s.id === anchorId)
      ?? plan.stations.find((s) => s.kind === "booth" || s.kind === "bar" || s.kind === "table")
      ?? plan.stations[0];
    if (!here) return;
    const tables = plan.stations.filter((s) => s.kind === "booth");
    const toTable = here.kind === "booth" || (venue.layout === "dining" && here.kind !== "bar" && tables.length > 0);
    // Food goes to my table (the one I'm at, or the nearest with a free seat).
    const nearest = (list: StationDef[]) => list.slice().sort((a, b) => Math.hypot(a.position[0] - me.x, a.position[1] - me.z) - Math.hypot(b.position[0] - me.x, b.position[1] - me.z));
    // Sitting at a table: it's brought to my place there, whatever I ordered it from.
    const myStation = seated && mySeat ? plan.stations.find((t) => t.id === mySeat.table) : undefined;
    const station = myStation ?? (here.kind === "booth" ? here
      : toTable ? tables.find((t) => t.id === myTable) ?? nearest(tables).find((t) => freeSeat(t) !== null) ?? tables[0]
      : here);
    const id = uniqueId(product.id);
    const seatIndex = myStation && mySeat ? mySeat.index : toTable ? (mySeat?.table === station.id ? mySeat.index : sitAt(station) ?? 0) : 0;

    if (kind === "bottle") {
      startBottleService(station, id, { username: citizen?.username ?? "you", mine: true });
      // Everyone in the club sees it arrive.
      emitRef.current?.({ type: "bottle", station: station.id });
      broadcastCityPulse({
        kind: "bottle",
        icon: "🍾",
        title: `@${citizen?.username ?? "someone"} popped VIP Bottles at ${venue.name}!`,
        subtitle: "Teleport to their 3D room now for +20 Social & +15 Energy!",
        href: `/place/${place.id}/${venue.id}`,
        cta: "Join Room ›",
        from: citizen?.username ?? "someone",
      });
      return;
    }
    const base = product.id.split(":").pop() ?? "";
    placeServed({ id, kind, position: nextSpot(station, seatIndex), rotation: station.rotation + Math.PI, tint: TINT[base] });
  };

  const onPlaced = useCallback((deliveryId: string, host: number) => {
    const spot = bottleSpots.current.get(deliveryId)?.[host];
    if (!spot) return;
    setServed((list) => [...list, { id: `${deliveryId}-${host}`, kind: "bottle" as const, position: spot, rotation: 0, sparkle: SPARKLE_SECONDS }].slice(-14));
    if (host === 0 && ownDeliveries.current.has(deliveryId)) {
      gameAudio.playCoinSound();
      boostNeed("social", 25);
      boostNeed("fun", 15);
      setToast("🍾 Your bottles have arrived — enjoy! · social +25 · fun +15");
      setTimeout(() => setToast((t) => (t?.startsWith("🍾 Your bottles") ? null : t)), 4000);
    }
  }, []);

  const onDeliveryDone = useCallback((deliveryId: string) => {
    bottleSpots.current.delete(deliveryId);
    ownDeliveries.current.delete(deliveryId);
    setDeliveries((d) => d.filter((x) => x.id !== deliveryId));
  }, []);

  // Counts toward "places visited" on the profile.
  useEffect(() => {
    const key = `${place.id}/${venue.id}`;
    updateCitizen((c) => (c.visited?.includes(key) ? c : { ...c, visited: [...(c.visited ?? []), key].slice(-500) }));
  }, [place.id, venue.id]);

  // ---------------------------------------------------------------- people nearby

  // Everyone comes in by the same door, so each citizen steps in at their own spot beside it.
  const spawn = useMemo<[number, number]>(() => {
    const id = citizen?.id ?? "";
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
    const slot = Math.abs(h) % 7;
    return [plan.entrance[0] + (slot - 3) * 0.8, plan.entrance[1] - (slot % 2) * 0.6];
  }, [citizen?.id, plan.entrance]);
  // What others see of me: where I'm standing or heading, and what I'm doing.
  // At a party everyone dances (some sit) unless they're doing something else.
  const shownAnimation: AvatarAnimation = party && playerAnimation === "idle" && !walkTo && citizen ? partyMood(citizen.id) : playerAnimation;
  // Not washed: flies (for me and everyone here).
  const dirty = isDirty(citizen?.needs?.hygiene);
  // Steering with the stick (Inside and Eye views): where it's taken me, for everyone to see.
  const stick = useRef<{ x: number; y: number; sprint?: boolean }>({ x: 0, y: 0 });
  const [stickRun, setStickRun] = useState(false);
  // Everything you can do here lives in the menu (middle right), so nothing overlaps the view or the stick.
  // The phone is in that bar too (so the app-wide floating phone button steps aside here).
  usePhoneButtonHere();
  const unreadMsgs = useUnreadTotal(citizen?.id);
  const [showButtons, setShowButtons] = useState(false);
  const [free, setFree] = useState<{ x: number; z: number; yaw: number; moving: boolean; running: boolean; walkAnim?: AvatarAnimation } | null>(null);
  const onStickMove = (x: number, z: number, yaw: number, moving: boolean) => {
    // Steering takes over from any tap-to-walk.
    if (moving && walkTo) setWalkTo(null);
    setFree({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, yaw, moving, running: stickRun || !!stick.current.sprint });
  };
  const onAutoWalkStep = useCallback((x: number, z: number, yaw: number, moving: boolean, anim?: AvatarAnimation) => {
    setFree({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, yaw, moving, running: false, walkAnim: anim });
  }, []);
  const me = free
    ? { x: free.x, z: free.z, face: free.yaw, animation: (free.moving ? (free.walkAnim ?? (free.running ? "run" : "walk")) : shownAnimation) as AvatarAnimation, lift: playerAnimation === "sit" ? seatLift : 0, dirty }
    : { x: walkTo?.point[0] ?? spawn[0], z: walkTo?.point[1] ?? spawn[1], face: walkTo?.face, animation: walkTo ? (walkTo.anim ?? "walk") : shownAnimation, lift: playerAnimation === "sit" ? seatLift : 0, dirty };
  const [bubbles, setBubbles] = useState<Record<string, string>>({});
  const bubble = useCallback((who: string, text: string) => {
    setBubbles((b) => ({ ...b, [who]: text }));
    setTimeout(() => setBubbles((b) => {
      if (b[who] !== text) return b;
      const next = { ...b };
      delete next[who];
      return next;
    }), BUBBLE_MS);
  }, []);
  const social: SocialContext = venue.layout === "club" ? "club" : venue.layout === "dining" ? "dining" : "venue";
  // Something to buy for someone here: a cocktail at a club, the cheapest treat at a café.
  const treat = useMemo(() => {
    const served = venue.products.filter((p) => serveKindOf(p) && serveKindOf(p) !== "bottle");
    if (social === "club") return served.find((p) => serveKindOf(p) === "cocktail") ?? served[0] ?? null;
    return served.slice().sort((a, b) => a.price - b.price)[0] ?? null;
  }, [venue.products, social]);

  /** Walks up to someone (stopping a step short, facing them), then runs `then`. */
  const approach = (p: { x: number; z: number }, then: () => void) => {
    const dx = me.x - p.x, dz = me.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    const stop: [number, number] = [p.x + (dx / d) * 1.1, p.z + (dz / d) * 1.1];
    walkThen(stop, then, Math.atan2(p.x - stop[0], p.z - stop[1]));
  };

  // Tapping someone shows what you can do with them; you don't have to walk over.
  const openPeer = (p: Peer) => {
    gameAudio.playClickSound();
    setActiveStation(null);
    setPanel({ kind: "peer", userId: p.userId });
  };

  /** The nearest bar, table or counter to someone: where a drink bought for them is put down. */
  const surfaceNear = (x: number, z: number) => {
    const surfaces = plan.stations.filter((s) => ["bar", "booth", "menu", "counter", "till", "reception"].includes(s.kind));
    return surfaces.sort((a, b) => Math.hypot(a.position[0] - x, a.position[1] - z) - Math.hypot(b.position[0] - x, b.position[1] - z))[0];
  };

  const treatPeer = (p: Peer) => {
    if (!treat) return;
    const kind = serveKindOf(treat);
    if (!kind || !adjustBalance(-treat.price)) { say(`Not enough AED — you need ${aed(treat.price)}.`); return; }
    gameAudio.playCoinSound();
    const station = surfaceNear(p.x, p.z);
    // At a table it goes in front of their seat.
    let seatIndex = 0;
    if (station?.kind === "booth") {
      const seats = seatsAt(venue, station);
      seatIndex = seats.map((st, i) => [i, Math.hypot(...((([x, , z]) => [x - p.x, z - p.z])(toRoom(station, [st.local[0], 0, st.local[1]])) as [number, number]))] as const).sort((a, b) => a[1] - b[1])[0]?.[0] ?? 0;
    }
    const position = station ? nextSpot(station, seatIndex) : ([p.x, 1.1, p.z] as [number, number, number]);
    const base = treat.id.split(":").pop() ?? "";
    const id = uniqueId("gift");
    placeServed({ id, kind, position, rotation: 0, tint: TINT[base] });
    emit({ type: "gift", gift: { name: treat.name, icon: treat.icon, serve: kind, position } }, p.userId);
    say(`${treat.icon} You bought @${p.username} a ${treat.name.toLowerCase()}`);
    setPanel(null);
  };

  // React to what others send me, as it arrives.
  const onRoomEvent = (e: Received) => {
    // An event in this hall: the host's moments and guests catching the bouquet go to the event screens.
    if (e.type === "hall_moment" || e.type === "bouquet_catch") {
      window.dispatchEvent(new CustomEvent(HALL_EVENT, { detail: e }));
      if (e.type === "hall_moment" && e.moment === "dance") { setPlayerAnimation("dance"); setTimeout(() => setPlayerAnimation((a) => (a === "dance" ? "idle" : a)), 20_000); }
    }
    // The party host's lights switch and "everyone dance", live.
    if (e.type === "party") {
      if (e.action === "lights") setLightsSet(!!e.on);
      else if (e.action === "drinks") serveDrinks(e.from.userId, e.from.username, [e.from.x, e.from.z]);
      else { setPlayerAnimation("dance"); setTimeout(() => setPlayerAnimation((a) => (a === "dance" ? "idle" : a)), 25_000); bubble(e.from.userId, "🪩 Everyone dance!"); }
    }
    if (e.type === "chat") {
      bubble(e.from.userId, e.text);
      // A buzz on phones so a message isn't missed.
      try { navigator.vibrate?.(80); } catch { /* not supported */ }
    }
    if (e.type === "bottle") {
      const station = plan.stations.find((s) => s.id === e.station);
      if (station) startBottleService(station, e.id, { username: e.from.username, mine: false });
      boostNeed("social", 20);
      boostNeed("fun", 15);
      boostNeed("energy", 15);
      say(`🥂 @${e.from.username} popped VIP Bottles for the room! +20 Social · +15 Fun · +15 Energy`);
    }
    if (e.type === "served") {
      const item = e.item;
      setServed((list) => (list.some((x) => x.id === item.id) ? list : [...list, { ...item, kind: item.kind as ServeKind }].slice(-24)));
    }
    if (e.type === "accept" && e.kind === "table") say(`🪑 @${e.from.username} is coming to sit with you.`);
    if (e.type === "accept" && e.kind === "dance" && e.spot) {
      // Turn to face them and dance.
      const [sx, sz] = e.spot;
      walkThen([me.x, me.z], () => { setPlayerAnimation("dance"); boostNeed("fun", 10); }, Math.atan2(sx - me.x, sz - me.z));
    }
    if (e.type === "wave") bubble(e.from.userId, "👋");
    if (e.type === "emote") { const fx = emoteFx(e.emote); if (fx) bubble(e.from.userId, fx); }
    if (e.type === "money") gameAudio.playCoinSound();
    if (e.type === "gift") boostNeed("social", 10);
    if (e.type === "boxing_challenge" && (e.targetId === myId || e.targetUsername === citizen?.username)) {
      gameAudio.playClickSound();
      setIncomingBoxingChallenge({
        challengerId: e.challengerId,
        challengerUsername: e.challengerUsername,
        challengerName: e.challengerName,
        purse: e.purse,
        challengerLook: e.challengerLook,
      });
    }
    if (e.type === "boxing_accept" && (e.challengerId === myId || e.challengerUsername === citizen?.username)) {
      gameAudio.playConfirmSound();
      setIncomingBoxingChallenge(null);
      say(`🔔 @${e.opponentUsername ?? "Opponent"} accepted the boxing bout! Ring ready!`);
      if (panel?.kind !== "peer") {
        setBoxingOpponent({
          userId: e.opponentId,
          username: e.opponentUsername ?? "Opponent",
          name: e.opponentUsername ?? "Opponent",
          look: e.opponentLook,
        });
        if (e.purse) setBoxingPurse(e.purse);
        setBoxingModalOpen(true);
      }
    }
    if (e.type === "boxing_decline" && (e.challengerId === myId || e.challengerUsername === citizen?.username)) {
      gameAudio.playClickSound();
      setIncomingBoxingChallenge(null);
      say(`❌ @${e.opponentUsername ?? "Opponent"} declined the boxing challenge. No fight.`);
    }
    if (e.type === "slap" && (e.targetId === myId || e.targetUsername === citizen?.username)) {
      gameAudio.playClickSound();
      bubble("me", "⚡ OUCH!");
      say(`👋⚡ @${e.from.username} slapped you! 1.2s to dodge or fight back!`);
      const faceYaw = Math.atan2(e.from.x - me.x, e.from.z - me.z);
      walkThen([me.x, me.z], () => {
        setPlayerAnimation("slap");
        setTimeout(() => setPlayerAnimation((a) => (a === "slap" ? "idle" : a)), 1800);
      }, faceYaw);
    }
    if (e.type === "brawl" && (e.targetId === myId || e.targetUsername === citizen?.username)) {
      gameAudio.playClickSound();
      bubble("me", "🥊 Square up!");
      say(`🥊💥 BRAWL! You and @${e.from.username} are fighting!`);
      const faceYaw = Math.atan2(e.from.x - me.x, e.from.z - me.z);
      walkThen([me.x, me.z], () => {
        setPlayerAnimation("fight");
        setTimeout(() => setPlayerAnimation((a) => (a === "fight" ? "idle" : a)), 7500);
      }, faceYaw);
    }
    if (e.type === "consumption") {
      setPeerConsumptions((prev) => ({ ...prev, [e.from.userId]: { action: e.action, prop: e.prop, tint: e.tint } }));
      setTimeout(() => {
        setPeerConsumptions((prev) => {
          const next = { ...prev };
          delete next[e.from.userId];
          return next;
        });
      }, 18000);
    }
    if (e.type === "spray_money") {
      gameAudio.playCoinSound();
      bubble(e.from.userId, `💸✨ Sprayed AED ${e.amount.toLocaleString()}!`);
      say(`💸✨ @${e.from.username} sprayed AED ${e.amount.toLocaleString()} cash in the room!`);
      boostNeed("fun", 15);
      boostNeed("social", 15);
      setPeerSpraying((prev) => ({ ...prev, [e.from.userId]: true }));
      setTimeout(() => {
        setPeerSpraying((prev) => {
          const next = { ...prev };
          delete next[e.from.userId];
          return next;
        });
      }, 4500);
    }
  };
  const roomKey = `venue:${place.id}/${venue.id}`;
  const room = useRoom(roomKey, me, onRoomEvent);
  const { peers, events, emit, myId } = room;
  // Locals: Dubai Life's hosts, shown with a "Local" tag. They take seats too, so count them when finding one.
  const localsHere = useLocalsInRoom(place.id, venue, plan, [...peers, me]);
  const localPeers = localsHere.peers;
  // Their avatars load once the room is up, so entering isn't slowed down by five extra characters.
  const [localsShown, setLocalsShown] = useState(false);
  useEffect(() => { const t = setTimeout(() => setLocalsShown(true), 3000); return () => clearTimeout(t); }, []);
  const peersRef = useRef(peers);
  useEffect(() => { peersRef.current = [...peers, ...localPeers]; });
  // Lets earlier handlers (bottle service) broadcast once the room exists.
  const emitRef = useRef(emit);
  useEffect(() => { emitRef.current = emit; });
  const [clock, setClock] = useState(0);
  // Re-check "typing…" each second while a conversation is open.
  useEffect(() => {
    if (panel?.kind !== "peer") return;
    const t = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(t);
  }, [panel?.kind]);

  // Back from being away (or just arrived): requests people made while I was gone pop up like live invites, if
  // they're still here.
  useEffect(() => {
    if (!citizen?.id) return;
    let live = true;
    const collect = () => setTimeout(() => {
      if (!live) return;
      void takeLiveRequests(roomKey).then((list) => {
        for (const q of list) {
          const from = peersRef.current.find((p) => p.userId === q.from.id && !p.away);
          if (from) room.inject({ type: "invite", kind: q.kind, table: q.table ?? undefined, id: `saved-${q.id}`, from, to: citizen.id, at: Date.now() });
          else say(`💤 While you were away, @${q.from.username} asked you ${askText(q.kind)}, but they've left.`);
        }
      });
    }, 2500);
    const first = collect();
    const onAway = (ev: Event) => { if (!(ev as CustomEvent<boolean>).detail) collect(); };
    window.addEventListener(AWAY_EVENT, onAway);
    return () => { live = false; clearTimeout(first); window.removeEventListener(AWAY_EVENT, onAway); };
    // Only per room and person; the room's helpers are read when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomKey, citizen?.id]);

  const acceptInvite = (e: Received & { type: "invite" }) => {
    // Their table: take a free seat with them (in a restaurant, then order).
    const table = e.table ? plan.stations.find((s) => s.id === e.table) : undefined;
    if (e.kind === "table" && table) {
      const seat = sitAt(table, { then: () => { boostNeed("social", 8); if (venue.layout === "dining") openMenu(); } });
      if (seat !== null) emit({ type: "accept", kind: "table" }, e.from.userId);
      return;
    }
    // Dance: stand facing them, a step away, and both dance.
    if (e.kind === "dance") {
      const dx = me.x - e.from.x, dz = me.z - e.from.z;
      const d = Math.hypot(dx, dz) || 1;
      const spot: [number, number] = d < 0.01 ? [e.from.x, e.from.z + 0.9] : [e.from.x + (dx / d) * 0.9, e.from.z + (dz / d) * 0.9];
      emit({ type: "accept", kind: "dance", spot }, e.from.userId);
      walkThen(spot, () => { setPlayerAnimation("dance"); boostNeed("fun", 10); boostNeed("social", 6); }, Math.atan2(e.from.x - spot[0], e.from.z - spot[1]));
      return;
    }
    emit({ type: "accept", kind: e.kind }, e.from.userId);
    approach(e.from, () => boostNeed("social", 8));
  };

  // ---------------------------------------------------------------- Locals

  const [gifts, setGifts] = useState<GiftStatus | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [localChat, setLocalChat] = useState<Record<string, Array<{ mine: boolean; text: string }>>>({});
  const localTalk = (id: string, ...lines: Array<{ mine: boolean; text: string }>) =>
    setLocalChat((c) => ({ ...c, [id]: [...(c[id] ?? []), ...lines].slice(-20) }));
  const hasLocals = localsHere.locals.length > 0;

  // Followed a Local here: they pay you for coming. Then see which gifts are still to be had.
  useEffect(() => {
    let live = true;
    const hop = takeHop(key);
    (async () => {
      if (hop) {
        const error = await claimGift(hop, "hop", key);
        if (live && !error) {
          gameAudio.playCoinSound();
          setToast(`🎉 You made it! @${hop.username} sent you AED ${GIFT_AMOUNT.hop.toLocaleString()}`);
          setTimeout(() => setToast((t) => (t?.startsWith("🎉 You made it") ? null : t)), 4500);
        }
      }
      const status = await giftStatus();
      if (live) setGifts(status);
    })();
    return () => { live = false; };
  }, [key]);

  // Latest values for the timers below.
  const live = useRef({ locals: localsHere.locals, gifts, offer, panel, now: localsHere.now, username: citizen?.username ?? "" });
  useEffect(() => { live.current = { locals: localsHere.locals, gifts, offer, panel, now: localsHere.now, username: citizen?.username ?? "" }; });

  // On arrival a Local says hello and offers a gift.
  const greetReady = !!gifts && localsHere.now > 0;
  useEffect(() => {
    if (!greetReady) return;
    const t = setTimeout(() => {
      const { locals, gifts: g, username } = live.current;
      const first = locals[0];
      if (first) {
        bubble(first.id, greeting(first, username, venue.name));
        if (!g?.welcome || !g?.daily) setOffer({ local: first, kind: !g?.welcome ? "welcome" : "daily" });
      }
    }, 4000);
    return () => clearTimeout(t);
  }, [greetReady, bubble, venue.name]);

  // Nobody here: after a while (not on arrival: the retention review, 2026-12-08), point to where the Locals are.
  useEffect(() => {
    if (hasLocals) return;
    const t = setTimeout(() => {
      const { offer: o, panel: p, now } = live.current;
      if (o || p) return;
      const to = elsewhere(place.id, venue.id, now);
      if (to) setOffer({ local: to.locals[0], kind: "invite", to, here: false });
    }, INVITE_AFTER_MS);
    return () => clearTimeout(t);
  }, [hasLocals, place.id, venue.id]);

  // Locals chat among themselves, and now and then (after the first few minutes) invite you somewhere else.
  useEffect(() => {
    if (!hasLocals) return;
    let n = 0;
    const t = setInterval(() => {
      const { locals, gifts: g, offer: o, panel: p, now } = live.current;
      if (!locals.length) return;
      n++;
      const who = locals[n % locals.length];
      if (n % 4 === 0 && n * 18000 >= INVITE_AFTER_MS && !o && !p && g && g.hops < 5) {
        const to = elsewhere(place.id, venue.id, now, who.id);
        if (to) {
          bubble(who.id, inviteLine(who, to.venue.name, n));
          setOffer({ local: who, kind: "invite", to, here: true });
          return;
        }
      }
      bubble(who.id, chatLine(who, n));
    }, 18000);
    return () => clearInterval(t);
  }, [hasLocals, bubble, place.id, venue.id]);

  const openLocal = (p: Peer) => {
    gameAudio.playClickSound();
    setActiveStation(null);
    setOffer(null);
    setPanel({ kind: "local", id: p.userId });
  };

  const takeGift = async (local: Local, kind: "welcome" | "daily") => {
    const error = await claimGift(local, kind);
    setOffer(null);
    if (!error) {
      gameAudio.playCoinSound();
      bubble(local.id, "Enjoy! 🥂");
      localTalk(local.id, { mine: false, text: `Here's AED ${GIFT_AMOUNT[kind].toLocaleString()} for you 🎁` });
      say(`💸 @${local.username} sent you AED ${GIFT_AMOUNT[kind].toLocaleString()}`);
      setGifts((g) => (g ? { ...g, [kind]: true } : g));
    } else if (error === "already") {
      setGifts(await giftStatus());
    } else {
      say(error);
    }
  };

  /** Goes with a Local to another venue (rewarded on arrival). */
  const goWith = (local: Local, to: Gathering) => {
    rememberHop(to.key, local.id);
    router.push(`/place/${to.place.id}/${to.venue.id}`);
  };

  const peerPanel = panel?.kind === "peer" ? peers.find((p) => p.userId === panel.userId) : undefined;
  useEffect(() => {
    if (peerPanel?.userId) {
      room.openThread(peerPanel.userId);
    }
  }, [peerPanel?.userId, room.openThread]);
  const unreadHere = Object.values(room.unread).reduce((a, b) => a + b, 0);
  const [peopleOpen, setPeopleOpen] = useState(false);

  // ---------------------------------------------------------------- moving around

  /** Tapped a free spot on the floor: walk there (never on top of someone). */
  const onFloor = (pt: [number, number]) => {
    const [w, d] = plan.size;
    let x = Math.min(w / 2 - 0.5, Math.max(-w / 2 + 0.5, pt[0]));
    let z = Math.min(d / 2 - 0.4, Math.max(-d / 2 + 0.6, pt[1]));
    for (const p of [...peers, ...localPeers]) {
      const dx = x - p.x, dz = z - p.z, dist = Math.hypot(dx, dz);
      if (dist < 0.65) {
        const push = (0.7 - dist) / (dist || 1);
        x += dist ? dx * push : 0.7;
        z += dist ? dz * push : 0;
      }
    }
    setPanel(null);
    setActiveStation(null);
    walkThen([x, z], () => {});
  };
  // Standing on the dance floor?
  const danceFloor = plan.stations.find((s) => s.kind === "dancefloor");
  const onDanceFloor = !!danceFloor && Math.abs(me.x - danceFloor.position[0]) < 2.6 && Math.abs(me.z - danceFloor.position[1]) < 2.6;

  // Phones: after the keyboard closes the page can be left scrolled; put it back.
  useEffect(() => {
    const reset = () => setTimeout(() => window.scrollTo(0, 0), 60);
    document.addEventListener("focusout", reset);
    return () => document.removeEventListener("focusout", reset);
  }, []);

  // ---------------------------------------------------------------- buying

  const buy = (product: Product) => {
    if (!citizen) return;

    // Item 8: Purchase idempotency lock to prevent double-spending
    const lockKey = `buy-${product.id}-${citizen.id}`;
    if (!acquirePurchaseLock(lockKey, 2500)) {
      say("Processing order, please wait…");
      return;
    }

    if (product.price > 0 && !adjustBalance(-product.price)) {
      releasePurchaseLock(lockKey);
      say(`Not enough AED — you need ${aed(product.price)}.`);
      return;
    }
    gameAudio.playCoinSound();
    passportStamp({ product: product.id });
    // A hotel room or suite is a staycation (Life & Fun).
    if (isStaycation(product.id)) logFun("staycation", place.id, venue.id, product.id);
    const item: InventoryItem = {
      uid: uniqueId(product.id),
      productId: product.id,
      storeId: venue.id,
      name: product.name,
      price: product.price,
      boughtAt: new Date().toISOString(),
      icon: product.icon,
      wearable: product.wearable,
      service: product.service,
    };
    const serveKind = serveKindOf(product);
    const base = product.id.split(":").pop() ?? "";
    const isBottle = serveKind === "bottle" || product.id.includes("bottle") || product.name.toLowerCase().includes("bottle service");
    const isDrink = isBottle || ["cocktail", "mocktail", "soda", "coffee", "tea", "smoothie"].includes(serveKind ?? "") || product.consumable?.need === "energy" || product.consumable?.need === "social";
    const isFood = !isDrink && (["plate", "dessert", "pastry"].includes(serveKind ?? "") || product.consumable?.need === "hunger");

    if (serveKind || isBottle || isFood || isDrink) {
      serve(product, serveKind ?? (isFood ? "plate" : "cocktail"));

      if (isBottle) {
        // Celebratory champagne drinking
        setActiveConsumption({ kind: "drink", propKind: "cocktail", tint: "#facc15" });
        emitRef.current?.({ type: "consumption", action: "drink", prop: "cocktail", tint: "#facc15" });
        setTimeout(() => setActiveConsumption((c) => (c?.propKind === "cocktail" ? null : c)), 25000);
      } else if (isDrink) {
        const drinkProp: ServeKind = (serveKind && ["cocktail", "mocktail", "soda", "coffee", "tea", "smoothie"].includes(serveKind)) ? serveKind : "cocktail";
        setActiveConsumption({ kind: "drink", propKind: drinkProp, tint: TINT[base] ?? "#f59e0b" });
        emitRef.current?.({ type: "consumption", action: "drink", prop: drinkProp, tint: TINT[base] ?? "#f59e0b" });
        setTimeout(() => setActiveConsumption((c) => (c?.propKind === drinkProp ? null : c)), 18000);
      } else if (isFood) {
        const foodProp: ServeKind = (serveKind && ["plate", "dessert", "pastry"].includes(serveKind)) ? serveKind : "plate";
        lifeEvent("meal");
        setActiveConsumption({ kind: "eat", propKind: foodProp, tint: TINT[base] });
        emitRef.current?.({ type: "consumption", action: "eat", prop: foodProp, tint: TINT[base] });
        setTimeout(() => setActiveConsumption((c) => (c?.propKind === foodProp ? null : c)), 20000);

        // In dining venues, walk/sit at table to eat if not seated
        if (venue.layout === "dining" && !seated) {
          const diningTables = plan.stations.filter((s) => s.kind === "booth" || s.kind === "table");
          const targetTable = diningTables.find((t) => t.id === myTable) ?? diningTables.find((t) => freeSeat(t) !== null);
          if (targetTable) sitAt(targetTable);
        }
      }
    }

    if (isBottle) {
      updateCitizen((c) => ({ ...c, inventory: [...(c.inventory ?? []), item] }));
      boostNeed("social", 30);
      boostNeed("fun", 20);
      say("🍾 Bottle service is on its way to your table — cheers!");
    } else if (product.consumable) {
      boostNeed(product.consumable.need, product.consumable.amount);
      if (!serveKind && !isFood && !isDrink && !seated) {
        setPlayerAnimation(venue.layout === "dining" ? "sit" : "clap");
        setTimeout(() => setPlayerAnimation("idle"), 3500);
      }
      say(`${product.icon} ${serveKind || isFood || isDrink ? "Served" : "Enjoyed"}: ${product.name} · ${product.consumable.need} +${product.consumable.amount}`);
      if (product.service) updateCitizen((c) => ({ ...c, inventory: [...(c.inventory ?? []), item] }));
    } else {
      updateCitizen((c) => ({
        ...c,
        inventory: [...(c.inventory ?? []), item],
        // Wear an accessory straight away if it was being tried on.
        worn: product.wearable && tryOn?.id === product.id ? [...(c.worn ?? []), item.uid] : c.worn,
      }));
      say(product.service ? `✅ Booked: ${product.name}` : `🛍️ Bought ${product.name} — it's in your bag.`);
    }
    setTryOn(null);
    setPanel(null);
  };

  // ---------------------------------------------------------------- jobs

  const job = venue.job;
  const worksHere = citizen?.job?.storeId === venue.id;
  // Measured when the staff conversation opens.
  const [now, setNow] = useState(0);
  const nextShiftIn = citizen?.job?.lastShiftAt ? Math.max(0, new Date(citizen.job.lastShiftAt).getTime() + SHIFT_COOLDOWN_MS - now) : 0;

  const finishInterview = (score: number) => {
    if (!job) return;
    if (score >= 2) {
      updateCitizen((c) => ({ ...c, job: { storeId: venue.id, storeName: venue.name, role: job.role, wage: job.wage } }));
      gameAudio.playCoinSound();
      say(`🎉 You're hired as ${job.role} at ${venue.name}! Wage AED ${job.wage} per shift.`);
      setTimeout(() => askForPush({ icon: "💼", title: "Your next shift", text: `Turn on notifications and we'll tell you when your next shift at ${venue.name} is ready.` }), 2500);
    } else {
      say("Thanks for coming in — not this time. You can apply again later.");
    }
    setPanel(null);
  };

  // Co-Presence Crowd Multiplier: +25% AED & XP per real player in the room (+25% if this is a live Happy Hour hotspot)
  const crowdMultiplier = Math.min(2.5, 1 + peers.length * 0.25 + (hasLocals ? 0.25 : 0));

  const shareVenueInvite = async () => {
    gameAudio.playClickSound();
    const refPart = citizen?.username ? `ref=${encodeURIComponent(citizen.username)}&` : "";
    const url = `${window.location.origin}/?${refPart}go=${encodeURIComponent(`/place/${place.id}/${venue.id}`)}`;
    const text = `Meet me in 3D at ${venue.name} (${place.name}) in Dubai Life! 🔥 Every friend in the room gives us +25% AED & XP Crowd Bonus!`;
    if (navigator.share) {
      try { await navigator.share({ title: `${venue.name} · Dubai Life`, text, url }); return; } catch { /* cancelled */ }
    }
    try { await navigator.clipboard.writeText(`${text} ${url}`); } catch { /* blocked */ }
    say("🔗 Room invite link copied — send it to friends for +25% Crowd Bonus!");
  };

  const buyRoundForRoom = () => {
    const roundCost = 120;
    if (!adjustBalance(-roundCost)) {
      say(`Not enough AED — a round for the room costs AED ${roundCost}.`);
      return;
    }
    gameAudio.playCoinSound();
    boostNeed("social", 25);
    boostNeed("fun", 15);
    boostNeed("energy", 15);
    gainSkill("charisma", 25);
    bubble("me", "🥂 Rounds on me, everyone!");
    for (const p of peers) {
      emit({ type: "gift", gift: { name: "House Round", icon: "🥂" } }, p.userId);
    }
    broadcastCityPulse({
      kind: "bottle",
      icon: "🥂",
      title: `@${citizen?.username ?? "someone"} bought a round for ${venue.name}!`,
      subtitle: "Join the room for +25% Crowd Bonus & free vibes!",
      href: `/place/${place.id}/${venue.id}`,
      cta: "Join Room ›",
      from: citizen?.username ?? "someone",
    });
    say("🥂 You treated the whole room! +25 Social · +15 Energy · +25 Charisma XP");
    setPeopleOpen(false);
  };

  const finishShift = (correct: number) => {
    if (!job || !citizen?.job) return;
    const basePay = Math.round((job.wage * correct) / job.shift.length);
    const pay = Math.round(basePay * crowdMultiplier);
    if (pay > 0) adjustBalance(pay);
    updateCitizen((c) => (c.job ? { ...c, job: { ...c.job, lastShiftAt: new Date().toISOString() } } : c));
    boostNeed("energy", -15);
    lifeEvent("shift");
    gainSkill("hustle", Math.round((10 + correct * 5) * crowdMultiplier));
    gameAudio.playCoinSound();
    const bonusNote = crowdMultiplier > 1 ? ` (🔥 ${crowdMultiplier.toFixed(2)}× Crowd Bonus!)` : "";
    say(`Shift done: ${correct}/${job.shift.length} happy · earned AED ${pay}${bonusNote}`);
    setPanel(null);
  };

  // ---------------------------------------------------------------- activities (Live 3D Animated Experiences)

  const startActivity = (a: NonNullable<Venue["activities"]>[number], at?: StationDef) => {
    setPanel(null);
    if (a.price && (citizen?.balance ?? 0) < a.price) {
      say(`⚠️ Not enough AED in your wallet! (Needs AED ${a.price})`);
      return;
    }
    if (a.price) {
      adjustBalance(-a.price);
    }
    // On a yacht: take the wheel and sail it yourself.
    if (a.id === "sail" && venue.layout === "yacht") { setSailing(true); return; }
    // The 3D attraction games (boxing, the courts, the souk…) open full screen; their result is said here.
    if (a.arcade) { openArcade({ game: a.arcade as ArcadeGameId, params: a.arcadeParams, onShare: (text) => say(text) }); return; }
    // Some activities are journeys of their own (the flight from the airport).
    if (a.href) { router.push(a.href); return; }
    // Rides and water activities are acted out in 3D (hire paid above).
    const def = rideFor(a);
    if (def && !ride && beginRide(def, a, at)) return;

    const cat = detectActivityCategory(a);
    let propKind: ServeKind | undefined = undefined;
    if (cat === "taste") {
      if (/karak|coffee|tea|gahwa|brew/i.test(a.label)) propKind = "coffee";
      else if (/cocktail|spritz|drink|lemonade|shake/i.test(a.label)) propKind = "mocktail";
      else propKind = "plate";
    }

    // Determine target location in venue for the 3D activity
    let targetPos: [number, number] = [0, 0];
    if (cat === "dance") {
      const df = plan.stations.find((s) => s.kind === "dancefloor");
      targetPos = df ? df.position : [0, 0];
    } else if (cat === "workout") {
      targetPos = [Math.min(plan.size[0] * 0.25, 2.0), 0];
    } else if (cat === "taste") {
      const bar = plan.stations.find((s) => s.kind === "bar" || s.kind === "counter" || s.kind === "menu");
      targetPos = at?.position ?? (bar ? bar.position : [0, 0]);
    } else {
      targetPos = at?.position ?? [0, 0];
    }

    // Sitting means going to the seat first, not sitting down on the spot
    if (a.animation === "sit" && at && seatsAt(venue, at).length) {
      sitAt(at);
      setActiveActivity(a);
      setActivityFX({ active: true, type: cat, combo: 0, burstKey: 0 });
      if (propKind) {
        setActiveConsumption({ kind: propKind === "plate" ? "eat" : "drink", propKind });
      }
    } else {
      walkThen(targetPos, () => {
        setActiveActivity(a);
        setActivityFX({ active: true, type: cat, combo: 0, burstKey: 0 });
        if (propKind) {
          setActiveConsumption({ kind: propKind === "plate" ? "eat" : "drink", propKind });
        }
        setPlayerAnimation(a.animation ?? (cat === "dance" ? "dance" : cat === "workout" ? "clap" : "idle"));
        say(`${a.icon} ${a.label} — Live 3D Experience started!`);
      });
    }
  };

  const handleActivityActionHit = (cat: ActivityCategory, rating: "perfect" | "great" | "good") => {
    setActivityFX((prev) => ({
      ...prev,
      combo: rating === "perfect" || rating === "great" ? prev.combo + 1 : 0,
      burstKey: rating === "perfect" ? prev.burstKey + 1 : prev.burstKey,
    }));

    if (rating === "perfect") {
      bubble("me", cat === "dance" ? "🔥 Perfect Rhythm!" : cat === "workout" ? "💪 Power Rep!" : "✨ Delicious!");
      if (localsShown && localPeers.length > 0 && Math.random() > 0.6) {
        bubble(localPeers[0].userId, "Look at those moves! 👏🔥");
      }
    }
  };

  const handleActivityFinish = (stats: { score: number; maxCombo: number; stars: number }) => {
    if (!activeActivity) return;
    const a = activeActivity;

    if (a.reward && !rewarded.has(a.id)) {
      const boostedReward = Math.round(a.reward * crowdMultiplier);
      adjustBalance(boostedReward);
      setRewarded(new Set(rewarded).add(a.id));
      const bonusNote = crowdMultiplier > 1 ? ` (${crowdMultiplier.toFixed(2)}× Crowd Bonus!)` : "";
      say(`${a.icon} ${a.label} — Challenge completed! +AED ${boostedReward}${bonusNote}`);
    } else {
      say(`${a.icon} ${a.label} completed!`);
    }

    if (a.need) {
      boostNeed(a.need.kind, a.need.amount);
    } else {
      boostNeed("fun", 20);
    }

    const cat = detectActivityCategory(a);
    if (cat === "dance") { lifeEvent("dance"); gainSkill("dance", Math.round(25 * crowdMultiplier)); }
    else if (cat === "workout") { lifeEvent("workout"); gainSkill("fitness", Math.round(25 * crowdMultiplier)); }
    else if (cat === "taste") { gainSkill("culture", Math.round(15 * crowdMultiplier)); }
    else { gainSkill("culture", Math.round(20 * crowdMultiplier)); }

    setActivityFX((prev) => ({ ...prev, burstKey: prev.burstKey + 1 }));
    gameAudio.playCoinSound();
    passportStamp({ activity: a.id });
  };

  const handleActivityClose = () => {
    setActiveActivity(null);
    setActivityFX({ active: false, type: "dance", combo: 0, burstKey: 0 });
    setActiveConsumption(null);
    setPlayerAnimation("idle");
  };

  // ---------------------------------------------------------------- render helpers

  const closeAll = () => { setPanel(null); setTryOn(null); setActiveStation(null); };
  const rowProps = {
    tryingOn: tryOn?.id ?? null,
    onOpen: (p: Product) => setPanel({ kind: "product", product: p }),
    onTry: (p: Product) => setTryOn(tryOn?.id === p.id ? null : p),
    onBuy: (p: Product) => setPanel({ kind: "confirm", product: p }),
  };

  let sheet: React.ReactNode = null;
  if (panel?.kind === "station") {
    const s = panel.station;
    const products = productsAt(s);
    const stationActs = activitiesAt(s);
    const activities = stationActs.length > 0 ? stationActs : (venue.activities ?? []);
    const ownedWearables = inventory.filter((i) => i.wearable);
    sheet = (
      <Sheet onClose={closeAll} title={s.label} subtitle={venue.name}>
        {s.kind === "fitting" && (
          <>
            <p className="text-xs text-slate-500">Try accessories on your avatar here. Clothing comes with your citizen&apos;s outfit and can&apos;t be swapped on avatars yet — you can still buy it.</p>
            {venue.products.filter((p) => p.wearable).map((p) => <ProductRow key={p.id} p={p} {...rowProps} />)}
            {ownedWearables.length > 0 && <button onClick={() => setPanel({ kind: "bag" })} className="w-full py-2 rounded-xl bg-slate-100 text-xs font-black text-slate-700">Your accessories ({ownedWearables.length})</button>}
          </>
        )}
        {activities.map((a) => (
          <button key={a.id} onClick={() => startActivity(a, s)} className="w-full flex items-center gap-3 p-3 rounded-2xl bg-indigo-50 border border-indigo-100 text-left">
            <span className="text-2xl">{a.icon}</span>
            <span className="flex-1 font-black text-sm text-slate-900">{a.label}</span>
            {a.reward ? <span className="text-[11px] font-black text-emerald-600">+AED {a.reward}</span> : null}
          </button>
        ))}
        {s.kind === "booth" && venue.layout === "dining" && (
          <button onClick={() => { setPanel(null); sitAt(s, { then: () => { if (tableMenu.length) say("🪑 You take a seat. Tap 🍽️ Order to order from your table."); } }); }} className="w-full p-3 rounded-2xl bg-indigo-50 border border-indigo-100 text-left font-black text-sm">🪑 Sit down</button>
        )}
        {s.kind !== "fitting" && products.map((p) => <ProductRow key={p.id} p={p} {...rowProps} />)}
        {s.kind !== "fitting" && products.length === 0 && activities.length === 0 && s.kind !== "booth" && <p className="text-xs text-slate-500">Nothing here right now.</p>}
      </Sheet>
    );
  } else if (panel?.kind === "tableMenu") {
    const drinks = tableMenu.filter((p) => { const k = serveKindOf(p); return k && !["plate", "dessert", "pastry"].includes(k); });
    const food = tableMenu.filter((p) => !drinks.includes(p));
    sheet = (
      <Sheet onClose={closeAll} title="🍽️ Order from your table" subtitle={`${venue.name} · brought to your seat`}>
        <p className="text-xs text-slate-500">Stay seated. What you order is served right here at your place, and everyone at the table sees it arrive.</p>
        {food.length > 0 && <p className="pt-1 text-[11px] font-black uppercase tracking-wider text-slate-400">Food</p>}
        {food.map((p) => <ProductRow key={p.id} p={p} {...rowProps} />)}
        {drinks.length > 0 && <p className="pt-1 text-[11px] font-black uppercase tracking-wider text-slate-400">Drinks</p>}
        {drinks.map((p) => <ProductRow key={p.id} p={p} {...rowProps} />)}
      </Sheet>
    );
  } else if (panel?.kind === "product") {
    const p = panel.product;
    const comparable = p.specs ? venue.products.filter((x) => x.specs && x.id !== p.id) : [];
    const other = panel.compareWith;
    const keys = [...new Set([...Object.keys(p.specs ?? {}), ...Object.keys(other?.specs ?? {})])];
    sheet = (
      <Sheet onClose={closeAll} title={p.name} subtitle={`${venue.name} · ${aed(p.price)}`} onBack={() => setPanel(seated && orderable(p) ? { kind: "tableMenu" } : null)}>
        <div className="text-6xl text-center py-2">{p.icon}</div>
        <p className="text-sm text-slate-600">{p.desc}</p>
        {keys.length > 0 && (
          <table className="w-full text-xs">
            <thead><tr className="text-slate-400"><th className="text-left font-bold py-1">Spec</th><th className="text-left font-bold">{p.name}</th>{other && <th className="text-left font-bold">{other.name}</th>}</tr></thead>
            <tbody>{keys.map((k) => <tr key={k} className="border-t border-slate-100"><td className="py-1 font-bold text-slate-500">{k}</td><td className="font-bold text-slate-900">{p.specs?.[k] ?? "—"}</td>{other && <td className="font-bold text-slate-900">{other.specs?.[k] ?? "—"}</td>}</tr>)}
              {other && <tr className="border-t border-slate-100"><td className="py-1 font-bold text-slate-500">Price</td><td className="font-black text-emerald-600">{aed(p.price)}</td><td className="font-black text-emerald-600">{aed(other.price)}</td></tr>}
            </tbody>
          </table>
        )}
        {comparable.length > 0 && (
          <select value={other?.id ?? ""} onChange={(e) => setPanel({ kind: "product", product: p, compareWith: comparable.find((x) => x.id === e.target.value) })} className="w-full h-9 rounded-xl border border-slate-200 bg-white text-xs font-bold px-2">
            <option value="">Compare with…</option>
            {comparable.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        <div className="flex gap-2 pt-1">
          {p.wearable && <button onClick={() => setTryOn(tryOn?.id === p.id ? null : p)} className="flex-1 py-2.5 rounded-xl bg-amber-400 text-slate-900 text-sm font-black">{tryOn?.id === p.id ? "Take off" : "Try on"}</button>}
          <button onClick={() => setPanel({ kind: "confirm", product: p })} className="flex-1 py-2.5 rounded-xl bg-emerald-500 text-white text-sm font-black">{p.service ? "Book" : "Buy"} · {aed(p.price)}</button>
        </div>
      </Sheet>
    );
  } else if (panel?.kind === "confirm") {
    const p = panel.product;
    const after = (citizen?.balance ?? 0) - p.price;
    sheet = (
      <Sheet onClose={closeAll} title={p.service ? "Confirm booking" : "Confirm purchase"} onBack={() => setPanel({ kind: "product", product: p })}>
        <div className="flex items-center gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-100">
          <span className="text-3xl">{p.icon}</span>
          <div className="flex-1"><div className="font-black text-slate-900">{p.name}</div><div className="text-[11px] text-slate-500">{venue.name}</div></div>
        </div>
        <dl className="text-sm space-y-1">
          <div className="flex justify-between"><dt className="text-slate-500">Price</dt><dd className="font-black">{aed(p.price)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Paid with</dt><dd className="font-bold">virtual AED wallet</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Balance after</dt><dd className={`font-black ${after < 0 ? "text-rose-600" : "text-slate-900"}`}>AED {after.toLocaleString()}</dd></div>
        </dl>
        {after < 0 && <p className="text-xs font-bold text-rose-600">You don&apos;t have enough AED for this.</p>}
        <button disabled={after < 0} onClick={() => buy(p)} className="w-full py-3 rounded-xl bg-emerald-500 disabled:opacity-50 text-white font-black">Confirm · {aed(p.price)}</button>
      </Sheet>
    );
  } else if (panel?.kind === "staff") {
    const featured = [...venue.products].filter((p) => !p.service).sort((a, b) => b.price - a.price)[Math.min(1, venue.products.length - 1)] ?? venue.products[0];
    sheet = (
      <Sheet onClose={closeAll} title={venue.staff.role} subtitle={venue.name}>
        <div className="p-3 rounded-2xl bg-slate-100 text-sm text-slate-700">“{venue.staff.greeting}”</div>
        {featured && <button onClick={() => setPanel({ kind: "product", product: featured })} className="w-full text-left p-3 rounded-2xl border border-slate-200 text-sm font-bold">✨ What do you recommend?</button>}
        <button onClick={() => setPanel({ kind: "search" })} className="w-full text-left p-3 rounded-2xl border border-slate-200 text-sm font-bold">🔎 Can you help me find something?</button>
        {job && worksHere && (
          <button disabled={nextShiftIn > 0} onClick={() => setPanel({ kind: "shift", step: 0, correct: 0 })} className="w-full text-left p-3 rounded-2xl border border-emerald-200 bg-emerald-50 text-sm font-bold disabled:opacity-60">
            🧑‍💼 Start my shift ({job.role}, AED {job.wage}){nextShiftIn > 0 ? ` — next shift in ${Math.ceil(nextShiftIn / 60000)} min` : ""}
          </button>
        )}
        {job && !worksHere && (
          <button onClick={() => setPanel({ kind: "interview", step: 0, score: 0 })} className="w-full text-left p-3 rounded-2xl border border-slate-200 text-sm font-bold">
            💼 Are you hiring? <span className="text-slate-500 font-normal">— {job.role}, AED {job.wage}/shift{citizen?.job ? ` (you'd leave ${citizen.job.storeName})` : ""}</span>
          </button>
        )}
        {!job && <p className="text-xs text-slate-500 px-1">No vacancies here at the moment.</p>}
        <button onClick={() => setPanel(null)} className="w-full p-2.5 rounded-2xl bg-slate-100 text-sm font-bold text-slate-600">👋 Thanks, bye</button>
      </Sheet>
    );
  } else if (panel?.kind === "activities") {
    const list = venue.activities ?? [];
    sheet = (
      <Sheet onClose={closeAll} title="Venue Activities & Experiences" subtitle={venue.name} onBack={() => setPanel(null)}>
        <p className="text-xs text-slate-500 mb-3">Participate in authentic Dubai activities, local rituals, and recreational experiences to boost your vitals and skills.</p>
        <div className="space-y-2">
          {list.map((a) => (
            <button
              key={a.id}
              onClick={() => startActivity(a)}
              className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-amber-50/70 hover:bg-amber-100/70 border border-amber-200/80 text-left transition-all active:scale-[0.98]"
            >
              <span className="text-3xl p-1 bg-white rounded-xl shadow-sm">{a.icon}</span>
              <div className="flex-1 min-w-0">
                <div className="font-black text-sm text-slate-900 leading-tight">{a.label}</div>
                {a.desc && <div className="text-[11px] text-slate-500 truncate mt-0.5">{a.desc}</div>}
                <div className="flex items-center gap-2 mt-1">
                  {a.need && (
                    <span className="text-[10px] font-black uppercase text-emerald-700 bg-emerald-100/70 px-1.5 py-0.5 rounded">
                      +{a.need.amount} {a.need.kind}
                    </span>
                  )}
                  {a.price && (
                    <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                      Cost: AED {a.price}
                    </span>
                  )}
                  {a.reward && !rewarded.has(a.id) && (
                    <span className="text-[10px] font-black text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded">
                      Bonus: +AED {a.reward}
                    </span>
                  )}
                </div>
              </div>
            </button>
          ))}
          {list.length === 0 && (
            <div className="text-center py-8 text-slate-400 text-xs">
              No special activities scheduled here right now. Check out the counter or menu!
            </div>
          )}
        </div>
      </Sheet>
    );
  } else if (panel?.kind === "search") {
    const q = query.trim().toLowerCase();
    const results = venue.products.filter((p) => !q || p.name.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q));
    sheet = (
      <Sheet onClose={closeAll} title="Find something" subtitle={venue.name} onBack={() => setPanel({ kind: "staff" })}>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search this store…" className="w-full h-10 pl-9 pr-3 rounded-xl bg-slate-100 text-sm font-bold outline-none" />
        </div>
        {results.map((p) => <ProductRow key={p.id} p={p} {...rowProps} />)}
        {results.length === 0 && <p className="text-xs text-slate-500">Nothing matches “{query}”.</p>}
      </Sheet>
    );
  } else if (panel?.kind === "interview" && job) {
    const q = job.interview[panel.step];
    sheet = (
      <Sheet onClose={closeAll} title={`Interview · ${job.role}`} subtitle={`Question ${panel.step + 1} of ${job.interview.length}`} onBack={() => setPanel({ kind: "staff" })}>
        <p className="text-sm font-bold text-slate-900">{q.q}</p>
        {q.options.map((o, i) => (
          <button key={o} onClick={() => {
            const score = panel.score + (i === q.answer ? 1 : 0);
            if (panel.step + 1 < job.interview.length) setPanel({ kind: "interview", step: panel.step + 1, score });
            else finishInterview(score);
          }} className="w-full text-left p-3 rounded-2xl border border-slate-200 text-sm font-bold hover:bg-slate-50">{o}</button>
        ))}
      </Sheet>
    );
  } else if (panel?.kind === "shift" && job) {
    const task = job.shift[panel.step];
    const right = venue.products.find((p) => p.id === task.productId);
    const decoys = venue.products.filter((p) => p.id !== task.productId && !p.service).slice(0, 2);
    const options = right ? [right, ...decoys].sort((a, b) => a.name.localeCompare(b.name)) : decoys;
    sheet = (
      <Sheet onClose={closeAll} title={`Shift · ${job.role}`} subtitle={`Customer ${panel.step + 1} of ${job.shift.length}`}>
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-sm"><strong>{task.customer}:</strong> “I&apos;m looking for {task.wants}.”</div>
        {options.map((p) => (
          <button key={p.id} onClick={() => {
            const correct = panel.correct + (p.id === task.productId ? 1 : 0);
            say(p.id === task.productId ? "😊 Perfect choice!" : `🤔 They wanted ${right?.name}.`);
            if (panel.step + 1 < job.shift.length) setPanel({ kind: "shift", step: panel.step + 1, correct });
            else finishShift(correct);
          }} className="w-full flex items-center gap-3 p-3 rounded-2xl border border-slate-200 text-left text-sm font-bold hover:bg-slate-50">
            <span className="text-xl">{p.icon}</span>{p.name}
          </button>
        ))}
      </Sheet>
    );
  } else if (panel?.kind === "local") {
    const lp = localPeers.find((p) => p.userId === panel.id);
    const local = localsHere.locals.find((l) => l.id === panel.id);
    if (lp && local) {
      const lines = localChat[local.id] ?? [];
      const to = elsewhere(place.id, venue.id, localsHere.now, local.id);
      const canHop = !!gifts && gifts.hops < 5;
      const reply = (mine: string, theirs: string) => { bubble("me", mine); bubble(local.id, theirs); localTalk(local.id, { mine: true, text: mine }, { mine: false, text: theirs }); lifeEvent("chat", local.id); gainSkill("charisma", 8); };
      const chip = "p-3 rounded-2xl bg-slate-50 border border-slate-100 text-left text-sm font-black";
      sheet = (
        <Sheet onClose={closeAll} title={`@${local.username}`} subtitle="✨ Local · Dubai Life host">
          <p className="text-[11px] text-slate-500 bg-amber-50 border border-amber-100 rounded-xl p-2">Locals are Dubai Life&apos;s hosts, not real players. They show you around and hand out gifts.</p>
          {lines.length > 0 && (
            <div className="space-y-1.5">
              {lines.map((m, i) => (
                <div key={i} className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-sm ${m.mine ? "ml-auto bg-sky-500 text-white" : "bg-amber-100 text-slate-900"}`}>{m.text}</div>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => reply("Hey! 👋", greeting(local, citizen?.username ?? "", venue.name))} className={chip}>👋 Say hi</button>
            <button onClick={() => reply("What's good here?", chatLine(local, lines.length + 1))} className={chip}>💬 Chat</button>
            {to && <button onClick={() => reply("Where's everyone?", inviteLine(local, to.venue.name, lines.length))} className={chip}>🎉 Where&apos;s the party?</button>}
            {social === "club" && (
              <button onClick={() => { setPanel(null); approach(lp, () => { setPlayerAnimation("dance"); boostNeed("fun", 8); }); bubble(local.id, "Let's go! 💃"); }} className={chip}>💃 Dance together</button>
            )}
          </div>
          {gifts && !gifts.welcome && <button onClick={() => takeGift(local, "welcome")} className="w-full py-3 rounded-2xl bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-900 font-black">🎁 Welcome gift · AED {GIFT_AMOUNT.welcome.toLocaleString()}</button>}
          {gifts && gifts.welcome && !gifts.daily && <button onClick={() => takeGift(local, "daily")} className="w-full py-3 rounded-2xl bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-900 font-black">🎁 Today&apos;s gift · AED {GIFT_AMOUNT.daily.toLocaleString()}</button>}
          {gifts && gifts.welcome && gifts.daily && <p className="text-[11px] text-slate-500 text-center">You&apos;ve had today&apos;s gift. Come back tomorrow for another!</p>}
          {to && (
            <button onClick={() => goWith(local, to)} className="w-full py-3 rounded-2xl bg-slate-900 text-white font-black">
              Go to {to.venue.name}{canHop ? ` · +AED ${GIFT_AMOUNT.hop.toLocaleString()}` : ""}
            </button>
          )}
        </Sheet>
      );
    } else {
      sheet = (
        <Sheet onClose={closeAll} title="They've moved on" subtitle="✨ Local">
          <p className="text-sm text-slate-500">This Local has gone somewhere else. Tap another one to say hi.</p>
        </Sheet>
      );
    }
  } else if (panel?.kind === "bag") {
    const wornIds = new Set(citizen?.worn ?? []);
    sheet = (
      <Sheet onClose={closeAll} title="Your bag" subtitle={`${inventory.length} item${inventory.length === 1 ? "" : "s"}`}>
        {inventory.length === 0 && <p className="text-xs text-slate-500">Things you buy around the city appear here.</p>}
        {[...inventory].reverse().map((i) => (
          <div key={i.uid} className="flex items-center gap-3 p-2.5 rounded-2xl bg-slate-50 border border-slate-100">
            <span className="text-2xl w-9 text-center">{i.icon ?? "🛍️"}</span>
            <div className="flex-1 min-w-0"><div className="font-black text-sm truncate">{i.name}</div><div className="text-[11px] text-slate-500">{i.service ? "Booking" : "Item"} · {aed(i.price)}</div></div>
            {i.wearable && (
              <button onClick={() => updateCitizen((c) => ({ ...c, worn: wornIds.has(i.uid) ? (c.worn ?? []).filter((x) => x !== i.uid) : [...(c.worn ?? []).filter((x) => (c.inventory ?? []).find((y) => y.uid === x)?.wearable !== i.wearable), i.uid] }))}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${wornIds.has(i.uid) ? "bg-amber-400 text-slate-900" : "bg-white border border-slate-200"}`}>
                {wornIds.has(i.uid) ? "Wearing ✓" : "Wear"}
              </button>
            )}
          </div>
        ))}
      </Sheet>
    );
  }

  const carryingState: CarryingState | undefined = activeConsumption
    ? {
        prop: <HandHeldProp kind={activeConsumption.propKind} tint={activeConsumption.tint} />,
        mode: activeConsumption.kind === "drink" ? "drink" : "eat",
      }
    : drinkInHand(partyDrink);

  return (
    <main className="fixed inset-0 w-screen h-[100dvh] overflow-hidden select-none font-sans bg-black text-slate-900 overscroll-none">
      <InteriorScene
        inside={cam === "inside" && !ride}
        eye={cam === "eye" && !ride}
        boat={cam === "boat" && !ride}
        drone={cam === "drone" && !ride}
        playerDirty={dirty}
        stick={inside && !ride ? stick : undefined}
        stickRun={stickRun}
        onStickMove={onStickMove}
        onAutoWalkStep={onAutoWalkStep}
        ride={ride}
        onRideEnd={onRideEnd}
        dim={!!party && !clubParty && (lightsSet ?? !!party.lightsOut)}
        extras={<>
          {castles.map((c) => <group key={`${c.at[0]},${c.at[1]}`} position={[c.at[0], 0, c.at[1]]}><SandCastle stage={c.stage} /></group>)}
          {party && <PartyDecor decor={party.decor} w={plan.size[0]} d={plan.size[1]} h={4.4} />}
          {/* Drinks at a party: a waitress brings them with a sparkler, to whoever ordered. */}
          <PartyHostesses runs={hostessRuns} onArrive={(r) => { if (r.who === citizen?.id) handPartyDrink(); }} onDone={(id) => setHostessRuns((list) => list.filter((x) => x.id !== id))} />
        </>}
        placeAt={placeAt}
        venue={venue}
        plan={plan}
        look={citizen?.look}
        worn={worn}
        playerAnimation={shownAnimation}
        playerLift={playerAnimation === "sit" ? seatLift : 0}
        start={spawn}
        walkTo={walkTo}
        onArrive={onArrive}
        onStation={openStation}
        onStaff={openStaff}
        staffAnimation={panel?.kind === "staff" || panel?.kind === "interview" ? "talk" : "idle"}
        highlight={activeStation}
        served={served}
        deliveries={deliveries}
        onPlaced={onPlaced}
        onDeliveryDone={onDeliveryDone}
        peers={peers}
        peerBadges={room.unread}
        bubbles={bubbles}
        onPeer={openPeer}
        locals={localsShown ? localPeers : undefined}
        onLocal={openLocal}
        onFloor={onFloor}
        onWallAdClick={(panelId) => {
          setSelectedAdPanel(panelId);
          setWallAdOpen(true);
        }}
        carrying={carryingState}
        peerConsumptions={peerConsumptions}
        peerSpraying={peerSpraying}
        vipTables={vipReservations}
        activityFX={activityFX}
      />
      {/* Clean screen: every button and panel out of the way for the whole view of the venue, and back again. */}
      <button onClick={() => setClean((c) => !c)} aria-label={clean ? "Show everything" : "Clean screen"} title={clean ? "Show everything" : "Clean screen"}
        className="absolute left-3 top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)] z-[60] w-10 h-10 rounded-full bg-white/95 shadow-lg border border-slate-200 flex items-center justify-center text-slate-700 active:scale-90 transition-transform">
        {clean ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
      </button>
      {/* Hidden, not removed: the music and anything open carry on underneath. */}
      <div className={clean ? "hidden" : "contents"}>
      {party && <PartyBanner party={party} className={BELOW_SPACE_TOP} />}
      {!party && !ride && <ClubRadioPill className={inside ? "bottom-[11rem]" : "bottom-[max(1.5rem,env(safe-area-inset-bottom))]"} />}
      {/* Inside and Eye views: the stick (walk-only indoors) to walk anywhere yourself. */}
      {inside && !ride && !panel && (
        <div className="absolute left-5 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-30"><MoveStick controls={stick} allowRun={false} /></div>
      )}

      {/* Proximity Station Actions & Venue Activities Bar in Inside & Eye views */}
      {inside && !ride && !panel && !activeActivity && (() => {
        const nearStations = plan.stations
          .map((s) => ({ s, d: Math.hypot(me.x - s.position[0], me.z - s.position[1]) }))
          .filter((x) => x.d <= 2.85)
          .sort((a, b) => a.d - b.d)
          .slice(0, 2)
          .map((x) => x.s);
        const staffDist = Math.hypot(me.x - plan.staff.position[0], me.z - plan.staff.position[1]);
        const nearStaff = staffDist <= 2.6;
        if (nearStations.length === 0 && !nearStaff) return null;
        const primary = nearStations[0];
        const acts = primary ? (activitiesAt(primary).length > 0 ? activitiesAt(primary) : (venue.activities ?? [])) : (venue.activities ?? []);
        return (
          <div className="pointer-events-auto absolute left-1/2 -translate-x-1/2 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-30 w-[92vw] max-w-md rounded-2xl border border-white/20 bg-slate-900/90 px-3 py-2 text-white shadow-2xl backdrop-blur-xl">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11px] font-black text-amber-300 truncate">
                ✨ {primary ? primary.label : venue.staff.role} · Actions & Activities
              </span>
              <span className="text-[9px] font-bold text-white/60">Tap to interact</span>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              {nearStations.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => openStation(s)}
                  className="flex items-center gap-1.5 shrink-0 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 px-2.5 py-1.5 text-left font-black text-[11px] shadow-sm transition active:scale-95"
                >
                  <span>✨ {s.label}</span>
                </button>
              ))}
              {nearStaff && (
                <button
                  type="button"
                  onClick={() => openStaff()}
                  className="flex items-center gap-1.5 shrink-0 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 px-2.5 py-1.5 text-left font-black text-[11px] shadow-sm transition active:scale-95"
                >
                  <span>🧑‍💼 Talk to {venue.staff.role}</span>
                </button>
              )}
              {acts.slice(0, 3).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => startActivity(a, primary)}
                  className="flex items-center gap-1.5 shrink-0 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white px-2.5 py-1.5 text-left text-[11px] font-black transition active:scale-95"
                >
                  <span>{a.icon}</span>
                  <span>{a.label}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })()}


      {sailing && (
        <SailJourney name={venue.name} onDone={(r) => {
          setSailing(false);
          if (r.finished) { adjustBalance(60); boostNeed("fun", 40); say(`⛵ Docked in ${r.seconds}s after all ${r.buoys} buoys · +AED 60`); }
          else say(`⛵ Back to the jetty · ${r.buoys} buoy${r.buoys === 1 ? "" : "s"} rounded`);
        }} />
      )}
      {ride && (
        <RideHUD
          key={ride.key}
          ride={ride.ride}
          result={rideResult?.result ?? null}
          isBest={!!rideResult?.isBest}
          reward={rideResult?.reward ?? null}
          onDone={closeRide}
          menu={ride.menu}
          balance={citizen?.balance ?? 0}
          onAgain={() => {
            const def = ride.ride;
            const a = (venue.activities ?? []).find((x) => x.ride === def.id);
            setRide(null); setRideResult(null);
            if (a) setTimeout(() => beginRide(def, a, rideAt.current), 0);
          }}
        />
      )}

      {/* Live 3D Interactive Venue Activity Experience Overlay */}
      {activeActivity && (
        <ActivityExperienceOverlay
          activity={activeActivity}
          venueName={venue.name}
          onActionHit={handleActivityActionHit}
          onFinish={handleActivityFinish}
          onClose={handleActivityClose}
        />
      )}

      <SceneLoadingOverlay label={`Entering ${venue.name}`} />
      <VenueLoadingCard venueKey={key} venueName={venue.name} pub={pub} paused={!!offer || !!panel} />
      {aboutOpen && pub && <VenueAbout venueName={venue.name} pub={pub} onClose={() => setAboutOpen(false)} />}
      <VenueWallAdModal venueId={venue.id} venueName={venue.name} open={wallAdOpen} onOpenChange={setWallAdOpen} initialPanelId={selectedAdPanel} />
      <VenueGuideModal venue={venue} open={guideOpen} onOpenChange={setGuideOpen} />
      <ClothingStoreModal open={clothingStoreOpen} onOpenChange={setClothingStoreOpen} storeName={venue.name} />

      {/* Item 7: Celebratory Bottle Service Announcement Banner */}
      {vipCelebration && (
        <div className="fixed inset-x-3 top-20 z-50 max-w-lg mx-auto pointer-events-none animate-in fade-in slide-in-from-top-4 duration-500">
          <div className="bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 p-0.5 rounded-3xl shadow-2xl">
            <div className="bg-slate-950 rounded-[22px] px-5 py-3.5 text-center space-y-1">
              <div className="flex items-center justify-center gap-1.5 text-amber-400 text-[10px] font-black uppercase tracking-widest">
                <span>✨</span>
                <span>VIP BOTTLE SERVICE CELEBRATION</span>
                <span>🍾</span>
              </div>
              <h2 className="text-base sm:text-lg font-black text-white leading-tight">
                <ProfileLink username={vipCelebration.username} /> just popped champagne at the VIP Booth!
              </h2>
              <p className="text-[11px] text-amber-200/80 font-medium">
                Sparklers ignited · VIP Booth reserved · Table status updated
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="absolute top-[max(0.75rem,env(safe-area-inset-top))] inset-x-3 z-30 flex items-center gap-2 pointer-events-none">
        <button onClick={() => router.push(`${CITIES[cityOfPlace(place.id)].path}?${place.venues.length > 1 ? "open" : "at"}=${place.id}`)} className="pointer-events-auto w-10 h-10 shrink-0 rounded-full bg-white/95 shadow-lg flex items-center justify-center" aria-label={place.venues.length > 1 ? `Back to ${place.name} directory` : "Leave"}>
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="pointer-events-auto bg-white/95 rounded-2xl shadow-lg px-3 py-1.5 min-w-0">
          <div className="font-black text-sm text-slate-900 truncate flex items-center gap-1">
            {venue.name}
            {pub?.claimed && <button onClick={() => setAboutOpen(true)} className="text-[10px] font-black text-sky-600 bg-sky-50 rounded-full px-1.5 py-0.5" aria-label="About this partner venue">✓ Partner · About</button>}
          </div>
          <div className="text-[11px] text-slate-500 truncate">{venue.category}{venue.zone ? ` · ${venue.zone}` : ""} · {place.name}{pub && !pub.claimed ? " · not affiliated" : ""}</div>
        </div>
        <div className="flex-1" />
        {/* Co-Presence Crowd Bonus Pill: shows live multiplayer multiplier & opens People/Invite sheet */}
        <button
          onClick={() => { gameAudio.playClickSound(); setPeopleOpen(true); }}
          title="Co-Presence Crowd Bonus: +25% AED & XP per real player in this room"
          className="pointer-events-auto shrink-0 whitespace-nowrap bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-full px-2.5 py-1.5 text-xs font-black shadow flex items-center gap-1 active:scale-95 transition-transform"
        >
          <span>🔥</span>
          <span>{crowdMultiplier.toFixed(2).replace(/\.00$/, ".0").replace(/(\.\d)0$/, "$1")}×</span>
          <span className="hidden md:inline">Crowd Bonus</span>
          {peers.length > 0 && <span className="px-1.5 py-0.2 rounded-full bg-slate-950/15 text-[10px]">+{peers.length}</span>}
        </button>
        {/* Phones show the balance short (2.2M) so the header fits on one line. */}
        <div className="pointer-events-auto shrink-0 whitespace-nowrap bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-full px-2.5 sm:px-3 py-1.5 text-xs font-black font-mono shadow">
          <span className="sm:hidden">AED {new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(citizen?.balance ?? 0)}</span>
          <span className="hidden sm:inline">AED {(citizen?.balance ?? 0).toLocaleString()}</span>
        </div>
        <button onClick={() => setGuideOpen(true)} className="pointer-events-auto w-10 h-10 shrink-0 rounded-full bg-white/95 shadow-lg flex items-center justify-center text-slate-700 hover:text-slate-950 transition-colors" title="Venue Guide" aria-label="Venue Guide">
          <HelpCircle className="w-4 h-4" />
        </button>
        <button onClick={() => setPanel({ kind: "bag" })} className="pointer-events-auto w-10 h-10 shrink-0 rounded-full bg-white/95 shadow-lg flex items-center justify-center" aria-label="Your bag"><ShoppingBag className="w-4 h-4" /></button>
        <button onClick={() => router.push(`/explore?at=${place.id}`)} className="pointer-events-auto h-10 w-10 sm:w-auto shrink-0 justify-center sm:px-3 rounded-full bg-slate-900 text-white shadow-lg flex items-center gap-1.5 text-xs font-black" aria-label="Exit to the city">
          <LogOut className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Exit</span>
        </button>
      </header>

      {/* The menu bar, middle right: the views (Above, Inside, Eyes), then the menu with everything you can do here.
          Hidden during a ride: the ride's own controls are there. */}
      {!panel && !ride && (
        <div className="absolute right-3 top-1/2 -translate-y-1/2 z-40 flex flex-col items-center gap-2 pointer-events-auto">
          <button onClick={() => { setPartyOpen(false); setShowButtons((v) => !v); }} aria-expanded={showButtons} aria-label="Menu"
            className={`w-14 h-14 rounded-[18px] shadow-xl flex flex-col items-center justify-center text-[10px] font-black ${showButtons ? "bg-slate-900 text-white" : "bg-white/95 text-slate-800"}`}>
            <span className="text-xl leading-none">{showButtons ? "✕" : "☰"}</span>{showButtons ? "Close" : "Menu"}
          </button>
          {/* One button for the views: tap to go Above → Inside → Eyes (→ Boat on a yacht). */}
          <ViewCycle big view={cam} views={venue.layout === "yacht" ? ["above", "inside", "eye", "boat", "drone"] : ["above", "inside", "eye"]} onChange={(v) => { gameAudio.playClickSound(); setCam(v as typeof cam); }} />
          {party && (
            <button onClick={() => { gameAudio.playClickSound(); setShowButtons(false); setPartyOpen((o) => !o); }} aria-expanded={partyOpen} aria-label="Party"
              className={`w-14 h-14 rounded-[18px] shadow-xl flex flex-col items-center justify-center text-[10px] font-black ${partyOpen ? "bg-slate-900 text-white" : "bg-gradient-to-br from-fuchsia-500 to-amber-400 text-white"}`}>
              <span className="text-xl leading-none">🎉</span>Party
            </button>
          )}
          {/* The phone, always one tap away (with unread messages). */}
          <button onClick={() => { gameAudio.playClickSound(); openPhone(); }} aria-label={unreadMsgs ? `Phone: ${unreadMsgs} unread` : "Phone"}
            className="relative w-14 h-14 rounded-[18px] shadow-xl bg-slate-900 text-white flex flex-col items-center justify-center text-[10px] font-black">
            <span className="text-xl leading-none">📱</span>Phone
            {unreadMsgs > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center ring-2 ring-white">{unreadMsgs > 99 ? "99+" : unreadMsgs}</span>}
          </button>
          {/* 📸 Photograph the scene and post it to the City. */}
          <SnapButton place={place.id} placeName={venue.name} className="!w-14 !h-14 !rounded-[18px]" />
          {/* 💃 Emotes: the move plays on your avatar and its emoji floats over you for everyone here. */}
          <EmoteButton userId={citizen?.id} onEmote={(em) => {
            setPlayerAnimation(em.look.clip);
            setTimeout(() => setPlayerAnimation((a) => (a === em.look.clip ? "idle" : a)), 4000);
            bubble("me", `${em.look.fx} ${em.name}`);
            emit({ type: "emote", emote: em.id });
          }} />
        </div>
      )}
      {/* Bottom right, opposite the stick: what this place is for (its activities), and the way outside. */}
      {!panel && !ride && (
        <div className="absolute right-4 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-40 flex flex-col items-end gap-2">
          {seated && tableMenu.length > 0 && (
            <button onClick={() => { gameAudio.playClickSound(); setPanel({ kind: "tableMenu" }); }}
              className="h-12 px-5 rounded-full bg-rose-600 text-white font-black shadow-xl text-sm flex items-center gap-1.5 active:scale-95 transition-all">🍽️ Order</button>
          )}
          {(venue.activities ?? []).length > 0 && (
            <button onClick={() => { gameAudio.playClickSound(); setPanel({ kind: "activities" }); }}
              className="h-11 px-4 rounded-full bg-gradient-to-r from-amber-400 to-amber-500 text-slate-950 font-black shadow-xl text-xs flex items-center gap-1.5 active:scale-95 transition-all">
              <Sparkles className="w-4 h-4 fill-slate-950" /> Activities ({(venue.activities ?? []).length})
            </button>
          )}
          <button onClick={() => { gameAudio.playClickSound(); router.push(`/street?from=${encodeURIComponent(place.id)}&v=${encodeURIComponent(venue.id)}`); }}
            className="h-12 px-5 rounded-full bg-emerald-600 text-white font-black shadow-xl text-sm flex items-center gap-1.5 active:scale-95 transition-all">🚪 Outside</button>
        </div>
      )}
      {!panel && !ride && partyOpen && party && (
        <FloatMenu label="Party" onClose={() => setPartyOpen(false)}>
          <PartyActions list party={party} lightsOut={lightsSet ?? !!party.lightsOut} onLights={setLightsSet}
          onDance={(seconds) => { setPlayerAnimation("dance"); setTimeout(() => setPlayerAnimation((a) => (a === "dance" ? "idle" : a)), seconds * 1000); }}
          pose={playerAnimation === "dance" || playerAnimation === "sit" ? playerAnimation : null} canSleep={false}
          onPose={(x) => setPlayerAnimation(x === "sit" ? "sit" : "idle")}
          announce={(text) => room.emit({ type: "chat", text })} broadcast={(action, on) => { room.emit({ type: "party", action, on }); if (action === "drinks") serveDrinks(citizen?.id ?? "me", citizen?.username ?? "you", [me.x, me.z]); }} />
        </FloatMenu>
      )}
      {!panel && !ride && showButtons && (
        <div onClickCapture={tapThenClose(() => setShowButtons(false))} className="absolute right-[5.25rem] top-1/2 -translate-y-1/2 z-40 flex flex-col items-end gap-2 max-h-[72dvh] overflow-y-auto pointer-events-auto pr-1">
          <span data-keep-menu className="contents"><InviteHere title={venue.name} label={`${venue.category} · ${place.name}`} text={`📍 Meet me at ${venue.name} (${place.name}) on Dubai Life!`}
            className="h-11 px-4 rounded-full bg-white text-fuchsia-700 font-black shadow-xl text-xs flex items-center gap-1.5 active:scale-95 transition-all" /></span>
          {!party && (
            <button onClick={() => { gameAudio.playClickSound(); openPartySheet({ kind: partyKind ?? "seminar", placeId: place.id, venueId: venue.id }); }}
              className="h-11 px-4 rounded-full bg-fuchsia-600 text-white font-black shadow-xl text-xs flex items-center gap-1.5 active:scale-95 transition-all">
              {isPromoter ? "📣 Promote an event here" : venue.layout === "yacht" ? "🛥️ Host a yacht party here" : partyKind ? `🎉 Host a ${partyKind === "club_night" ? "club night" : partyKind === "pool_party" ? "pool party" : "dinner"} here` : "🎤 Host a seminar here"}
            </button>
          )}
          {(venue.layout === "boutique" || venue.category.toLowerCase().includes("fashion")) && (
            <button onClick={() => setClothingStoreOpen(true)} className="h-11 px-4 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 font-black shadow-xl text-xs flex items-center gap-1.5 active:scale-95 transition-all">
              <Shirt className="w-4 h-4" /> 3D Fitting Room
            </button>
          )}
          <button onClick={openStaff} className="h-11 px-4 rounded-full bg-white/95 shadow-xl text-xs font-black flex items-center gap-1.5"><MessageCircle className="w-4 h-4" /> Talk to {venue.staff.role.toLowerCase()}</button>
          <button onClick={() => setWallAdOpen(true)} className="h-11 px-4 rounded-full bg-white/95 shadow-xl text-xs font-black flex items-center gap-1.5 text-slate-900 hover:bg-slate-50"><Megaphone className="w-4 h-4 text-amber-500" /> Wall Ad</button>
          {job && <button onClick={openStaff} className="h-11 px-4 rounded-full bg-white/95 shadow-xl text-xs font-black flex items-center gap-1.5"><Briefcase className="w-4 h-4" /> {worksHere ? "Work a shift" : "Jobs"}</button>}
          {onDanceFloor && playerAnimation !== "dance" && (
            <button onClick={() => { setPlayerAnimation("dance"); boostNeed("fun", 6); lifeEvent("dance"); gainSkill("dance", 8); }} className="h-11 px-4 rounded-full bg-fuchsia-500 text-white shadow-xl text-xs font-black flex items-center gap-1.5">💃 Dance</button>
          )}
          {playerAnimation !== "idle" && <button onClick={() => setPlayerAnimation("idle")} className="h-11 px-4 rounded-full bg-amber-400 shadow-xl text-xs font-black flex items-center gap-1.5"><Sparkles className="w-4 h-4" /> Stop</button>}
          <button onClick={() => setPeopleOpen(true)} aria-label={`Chat${unreadHere ? `, ${unreadHere} unread` : ""}`}
            className={`relative h-11 w-11 shrink-0 rounded-full shadow-xl flex items-center justify-center ${unreadHere ? "bg-sky-500 text-white animate-pulse" : "bg-white/95"}`}>
            <MessagesSquare className="w-5 h-5" />
            {unreadHere > 0 && <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center ring-2 ring-white">{unreadHere}</span>}
          </button>
        </div>
      )}

      {/* Who's here: open a chat with anyone in the venue + Co-Op Crowd Multiplier & Invite */}
      {peopleOpen && (
        <Sheet onClose={() => setPeopleOpen(false)} title="People & Co-Op Boost" subtitle={peers.length ? `${peers.length} citizen${peers.length === 1 ? "" : "s"} in ${venue.name}` : venue.name}>
          <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-white p-3.5 space-y-2.5 border border-amber-400/30">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-2xl">🔥</span>
                <div>
                  <div className="text-xs font-black uppercase tracking-wider text-amber-300">Active Crowd Multiplier</div>
                  <div className="text-sm font-black">{crowdMultiplier.toFixed(2)}× Shift Pay, Activity AED & XP</div>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-amber-400 text-slate-950 font-black text-xs">
                {peers.length} live
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-snug">
              Every real player in this 3D room adds <b className="text-amber-300">+25% AED & Skill XP</b> for everyone here (up to 2.5×). Bring friends in now!
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
              <button
                onClick={shareVenueInvite}
                className="h-10 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 active:scale-95"
              >
                <Share2 className="w-3.5 h-3.5" /> Invite Friend (+25% Pay)
              </button>
              <button
                onClick={buyRoundForRoom}
                className="h-10 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-black text-xs flex items-center justify-center gap-1.5 border border-white/15 active:scale-95"
              >
                <span>🥂</span> Treat Room (AED 120)
              </button>
            </div>
          </div>

          {peers.length === 0 && <p className="text-xs text-slate-500 pt-1">No other real players in this room yet — tap <b>Invite Friend</b> above to summon friends straight here!</p>}
          {peers.map((p) => (
            <button key={p.userId} onClick={() => { setPeopleOpen(false); setPanel({ kind: "peer", userId: p.userId, startIn: "chat" }); }}
              className="w-full flex items-center gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-100 text-left">
              <span className="w-10 h-10 rounded-full bg-gradient-to-br from-sky-400 to-fuchsia-500 text-white font-black flex items-center justify-center">{p.name.slice(0, 1).toUpperCase()}</span>
              <span className="flex-1 min-w-0"><span className="block font-black text-sm truncate">{p.name}</span><span className="block text-[11px] text-sky-600 font-bold"><ProfileLink username={p.username} /></span></span>
              {room.unread[p.userId] ? <span className="min-w-6 h-6 px-1.5 rounded-full bg-rose-500 text-white text-xs font-black flex items-center justify-center">{room.unread[p.userId]}</span> : <MessagesSquare className="w-4 h-4 text-slate-400" />}
            </button>
          ))}
          {localPeers.length > 0 && <p className="pt-2 text-[11px] font-black uppercase tracking-wide text-amber-600">Locals · Dubai Life hosts</p>}
          {localPeers.map((p) => (
            <button key={p.userId} onClick={() => { setPeopleOpen(false); openLocal(p); }}
              className="w-full flex items-center gap-3 p-3 rounded-2xl bg-amber-50 border border-amber-100 text-left">
              <span className="w-10 h-10 rounded-full bg-gradient-to-br from-amber-300 to-orange-400 text-slate-900 font-black flex items-center justify-center">✨</span>
              <span className="flex-1 min-w-0"><span className="block font-black text-sm truncate">{p.name}</span><span className="block text-[11px] text-amber-700 font-bold"><ProfileLink username={p.username} /> · Local</span></span>
            </button>
          ))}
        </Sheet>
      )}

      {/* A Local's offer: a gift, or come along somewhere else */}
      {offer && !panel && !ride && (
        // On top of everything (above the bars and buttons) so it can always be taken or closed.
        <div className="absolute bottom-[calc(max(1rem,env(safe-area-inset-bottom))+8.75rem)] sm:bottom-[calc(max(1rem,env(safe-area-inset-bottom))+3.75rem)] left-1/2 -translate-x-1/2 z-[60] w-[min(92vw,400px)] pointer-events-auto">
          <div className="rounded-2xl bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 shadow-2xl p-3 flex items-center gap-3 animate-in slide-in-from-bottom-4 fade-in duration-300">
            <span className="text-2xl">{offer.kind === "invite" ? "🎉" : "🎁"}</span>
            <div className="flex-1 min-w-0 text-xs">
              <div className="font-black text-sm leading-tight">
                {offer.kind === "invite"
                  ? offer.here ? `@${offer.local.username}: come to ${offer.to.venue.name}!` : `✨ ${offer.to.locals.length} Locals are at ${offer.to.venue.name}`
                  : `@${offer.local.username} wants to send you AED ${GIFT_AMOUNT[offer.kind].toLocaleString()}`}
              </div>
              <div className="opacity-80 font-bold">
                {offer.kind === "invite" ? (gifts && gifts.hops < 5 ? `Go now and get AED ${GIFT_AMOUNT.hop.toLocaleString()} when you arrive` : "Join them there") : offer.kind === "welcome" ? "A welcome gift from a Local" : "Your gift for today"}
              </div>
            </div>
            <button onClick={() => (offer.kind === "invite" ? goWith(offer.local, offer.to) : takeGift(offer.local, offer.kind))} className="px-3 py-2 rounded-xl bg-slate-950 text-white text-xs font-black shrink-0">
              {offer.kind === "invite" ? "Go" : "Accept"}
            </button>
            <button onClick={() => setOffer(null)} className="w-9 h-9 rounded-full bg-black/10 flex items-center justify-center shrink-0" aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
          </div>
        </div>
      )}

      {/* Bottle service: everyone sees who's spending */}
      {baller && (
        <div className="absolute top-28 left-1/2 -translate-x-1/2 z-40 pointer-events-none w-[min(92vw,420px)]">
          <div className="rounded-2xl bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 text-slate-950 text-center px-4 py-3 shadow-2xl ring-4 ring-amber-300/50 animate-in zoom-in-95 fade-in duration-300">
            <div className="text-2xl">🍾🎆🍾</div>
            <div className="font-black text-lg leading-tight">{baller.mine ? "You're the baller tonight!" : `@${baller.name} ordered bottle service!`}</div>
            <div className="text-xs font-bold opacity-80">{baller.mine ? "Bottles and sparklers are on their way to your booth" : "Big spender in the house 💸"}</div>
          </div>
        </div>
      )}
      {!panel && <p className="hidden sm:block absolute bottom-[4.5rem] left-1/2 -translate-x-1/2 z-20 text-[11px] font-bold text-white/90 bg-black/40 rounded-full px-3 py-1 pointer-events-none whitespace-nowrap">Tap the floor to walk · tap a counter or person to interact · drag to look around</p>}

      {sheet}
      {peerPanel && (
        <PeerPanel
          key={peerPanel.userId}
          peer={peerPanel}
          context={social}
          balance={citizen?.balance ?? 0}
          treat={treat}
          onClose={() => setPanel(null)}
          messages={room.messages.filter((m) => m.with === peerPanel.userId || m.with === peerPanel.username || m.with?.toLowerCase() === peerPanel.username.toLowerCase())}
          typing={room.isTyping(peerPanel.userId, clock)}
          onTyping={() => room.typingTo(peerPanel.userId)}
          onThread={(open) => room.openThread(open ? peerPanel.userId : null)}
          startIn={panel?.kind === "peer" ? panel.startIn : undefined}
          unread={room.unread[peerPanel.userId] ?? 0}
          onChat={(text) => { room.say(peerPanel.userId, text, venue.name); bubble("me", text); }}
          onSendMoney={async (amount) => {
            const error = await sendMoney(peerPanel, amount, venue.name);
            if (!error) {
              emit({ type: "money", amount }, peerPanel.userId);
              gameAudio.playCoinSound();
              say(`💸 Sent AED ${amount.toLocaleString()} to @${peerPanel.username}`);
            }
            return error;
          }}
          onWave={() => {
            setPlayerAnimation("wave");
            setTimeout(() => setPlayerAnimation((a) => (a === "wave" ? "idle" : a)), 2500);
            emit({ type: "wave" }, peerPanel.userId);
            bubble("me", "👋");
            setPanel(null);
          }}
          onSlap={(targetPeer) => {
            const dx = me.x - targetPeer.x;
            const dz = me.z - targetPeer.z;
            const d = Math.hypot(dx, dz) || 1;
            const doSlap = () => {
              gameAudio.playClickSound();
              setPlayerAnimation("slap");
              bubble("me", "👋⚡ SLAP!");
              say(`👋⚡ You slapped @${targetPeer.username}!`);
              broadcastRoomEvent({
                type: "slap",
                targetId: targetPeer.userId,
                targetUsername: targetPeer.username,
              });
              setTimeout(() => {
                setPlayerAnimation((a) => (a === "slap" ? "idle" : a));
              }, 2200);
            };

            const spot: [number, number] = [targetPeer.x + (dx / d) * 0.55, targetPeer.z + (dz / d) * 0.55];
            const faceYaw = Math.atan2(targetPeer.x - spot[0], targetPeer.z - spot[1]);
            bubble("me", "😡 Watch it!");
            say(`🚶 Marching to slap @${targetPeer.username}...`);
            walkThen(spot, doSlap, faceYaw, "angry_walk");
          }}
          onFight={(targetPeer) => {
            const dx = me.x - targetPeer.x;
            const dz = me.z - targetPeer.z;
            const d = Math.hypot(dx, dz) || 1;
            const doFight = () => {
              gameAudio.playClickSound();
              setPlayerAnimation("fight");
              bubble("me", "🥊💥 Let's GO!");
              say(`🥊💥 BRAWL started with @${targetPeer.username}!`);
              broadcastRoomEvent({
                type: "brawl",
                targetId: targetPeer.userId,
                targetUsername: targetPeer.username,
              });
              setTimeout(() => {
                setPlayerAnimation((a) => (a === "fight" ? "idle" : a));
              }, 7500);
            };

            const spot: [number, number] = [targetPeer.x + (dx / d) * 0.65, targetPeer.z + (dz / d) * 0.65];
            const faceYaw = Math.atan2(targetPeer.x - spot[0], targetPeer.z - spot[1]);
            bubble("me", `😡 We're fighting now, @${targetPeer.username}!`);
            say(`😡 Stomping towards @${targetPeer.username} in anger...`);
            walkThen(spot, doFight, faceYaw, "angry_walk");
          }}
          onSpray={(targetPeer, amount) => {
            const dx = me.x - targetPeer.x;
            const dz = me.z - targetPeer.z;
            const d = Math.hypot(dx, dz) || 1;
            const doSpray = async () => {
              let err = await sendMoney(targetPeer, amount, venue.name);
              if (err && adjustBalance(-amount)) {
                err = null;
              }
              gameAudio.playCoinSound();
              setPlayerAnimation("spray_money");
              bubble("me", `💸✨ Sprayed AED ${amount.toLocaleString()}!`);
              say(`💸✨ You sprayed AED ${amount.toLocaleString()} cash on @${targetPeer.username}!`);
              broadcastRoomEvent({
                type: "spray_money",
                targetId: targetPeer.userId,
                targetUsername: targetPeer.username,
                amount,
              });
              setTimeout(() => {
                setPlayerAnimation((a) => (a === "spray_money" ? "idle" : a));
              }, 4500);
            };

            if (d > 0.85) {
              const spot: [number, number] = [targetPeer.x + (dx / d) * 0.70, targetPeer.z + (dz / d) * 0.70];
              const faceYaw = Math.atan2(targetPeer.x - spot[0], targetPeer.z - spot[1]);
              say(`🚶 Walking close to @${targetPeer.username} to spray cash...`);
              walkThen(spot, () => {
                void doSpray();
              }, faceYaw);
            } else {
              void doSpray();
            }
          }}
          canInviteToTable={!!myTable && (venue.layout === "club" || venue.layout === "dining" || venue.layout === "lobby")}
          onInvite={(kind) => {
            // They're away (not connected): save the request; it pops up when they're back (for 5 minutes).
            if (peerPanel.away) {
              const them = peerPanel;
              void sendLiveRequest(roomKey, them.userId, kind, citizen?.username ?? "someone", venue.name, kind === "table" ? myTable ?? undefined : undefined).then((id) => {
                if (!id) { say("Couldn't send that. Try again."); return; }
                say(`💤 @${them.username} is away. They'll get your request when they're back (it lasts ${LIVE_REQUEST_MINUTES} minutes).`);
                setTimeout(() => void liveRequestStatus(id).then((st) => { if (st !== "delivered") say(`⌛ @${them.username} didn't come back in time.`); }), LIVE_REQUEST_MINUTES * 60_000 + 5000);
              });
              setPanel(null);
              return;
            }
            emit({ type: "invite", kind, table: kind === "table" ? myTable ?? undefined : undefined }, peerPanel.userId);
            say(kind === "dance" ? `💃 Asked @${peerPanel.username} to dance` : kind === "table" ? `🪑 Invited @${peerPanel.username} to your table` : `🙌 Invited @${peerPanel.username} over`);
            setPanel(null);
          }}
          onTreat={() => treatPeer(peerPanel)}
          onFriend={async () => {
            if (!myId) return "Log in to add friends.";
            const r = await befriend(myId, peerPanel);
            if (r === "sent") emit({ type: "friend" }, peerPanel.userId);
            return r === "friends" ? `You and @${peerPanel.username} are now friends 🤝` : r === "sent" ? "Friend request sent" : r === "blocked" ? "You can't add them." : "Couldn't send the request — try again.";
          }}
        />
      )}
      <SocialFeed
        events={events}
        readingWith={panel?.kind === "peer" ? panel.userId : null}
        onReply={(e) => { const p = peers.find((x) => x.userId === e.from.userId); if (p) setPanel({ kind: "peer", userId: p.userId, startIn: "chat" }); }}
        onAccept={acceptInvite}
        onFriend={async (e) => { if (myId) { const r = await befriend(myId, e.from); say(r === "friends" ? `🤝 You and @${e.from.username} are now friends` : "Couldn't add them — try again."); } }}
      />
      {peers.length === 0 && localPeers.length > 0 && !panel && (
        <div className="absolute left-3 top-[124px] sm:top-20 z-30 bg-amber-400/95 text-slate-900 rounded-full px-3 py-1 text-[11px] font-black shadow-lg pointer-events-none">
          ✨ {localPeers.length} Locals here · tap one to say hi
        </div>
      )}
      {peers.length > 0 && !panel && (
        <div className="absolute left-3 top-[124px] sm:top-20 z-30 bg-sky-500/90 text-white rounded-full px-3 py-1 text-[11px] font-black shadow-lg pointer-events-none">
          👥 {peers.length} {peers.length === 1 ? "person" : "people"} here · tap them to say hi
        </div>
      )}

      {toast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 bg-slate-950/90 text-white text-xs sm:text-sm font-bold px-4 py-2 rounded-full shadow-2xl flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-400" /> {toast}
        </div>
      )}

      {incomingBoxingChallenge && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-50 w-[92vw] max-w-md bg-gradient-to-r from-red-950 via-slate-900 to-red-950 text-white rounded-3xl p-4 shadow-2xl border-2 border-red-500/80 animate-in fade-in slide-in-from-top-4 duration-300">
          <div className="flex items-start gap-3">
            <div className="w-12 h-12 rounded-2xl bg-red-600 flex items-center justify-center text-2xl shadow-lg shrink-0">
              🥊
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider bg-red-500 text-white px-2 py-0.5 rounded-full">
                  Bout Challenge
                </span>
                <span className="text-[11px] font-mono font-bold text-amber-400">
                  Purse: AED {incomingBoxingChallenge.purse.toLocaleString()}
                </span>
              </div>
              <h4 className="text-sm font-black text-white mt-1 truncate">
                <ProfileLink username={incomingBoxingChallenge.challengerUsername} /> challenged you!
              </h4>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Full 3D Celebrity Boxing Ring match. Accept to enter the ring, or decline to cancel.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 mt-3 pt-3 border-t border-white/10">
            <button
              onClick={() => {
                gameAudio.playClickSound();
                broadcastRoomEvent({
                  type: "boxing_decline",
                  challengerId: incomingBoxingChallenge.challengerId,
                  challengerUsername: incomingBoxingChallenge.challengerUsername,
                  opponentId: myId ?? citizen?.username ?? "opponent",
                  opponentUsername: citizen?.username ?? "Opponent",
                });
                setIncomingBoxingChallenge(null);
                say("❌ Declined boxing challenge.");
              }}
              className="flex-1 py-2 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-black transition active:scale-95"
            >
              ✕ Deny
            </button>
            <button
              onClick={() => {
                gameAudio.playConfirmSound();
                broadcastRoomEvent({
                  type: "boxing_accept",
                  challengerId: incomingBoxingChallenge.challengerId,
                  challengerUsername: incomingBoxingChallenge.challengerUsername,
                  opponentId: myId ?? citizen?.username ?? "opponent",
                  opponentUsername: citizen?.username ?? "Opponent",
                  purse: incomingBoxingChallenge.purse,
                  opponentLook: citizen?.look,
                });
                setBoxingOpponent({
                  userId: incomingBoxingChallenge.challengerId,
                  username: incomingBoxingChallenge.challengerUsername,
                  name: incomingBoxingChallenge.challengerName || incomingBoxingChallenge.challengerUsername,
                  look: incomingBoxingChallenge.challengerLook,
                });
                setBoxingPurse(incomingBoxingChallenge.purse);
                setBoxingModalOpen(true);
                setIncomingBoxingChallenge(null);
                say("🔔 Boxing bout accepted! Entering the 3D Ring!");
              }}
              className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-red-600 to-amber-500 hover:brightness-110 text-white text-xs font-black shadow-lg shadow-red-600/40 transition active:scale-95 flex items-center justify-center gap-1.5"
            >
              <span>🥊</span> Accept Bout
            </button>
          </div>
        </div>
      )}

      {boxingModalOpen && boxingOpponent && (
        <CelebrityBoxingModal
          open={boxingModalOpen}
          onOpenChange={setBoxingModalOpen}
          opponent={boxingOpponent}
          initialPurse={boxingPurse}
          onBroadcastResult={(summary) => {
            say(summary);
          }}
        />
      )}
      </div>
    </main>
  );
}

function ProductRow({ p, tryingOn, onOpen, onTry, onBuy }: { p: Product; tryingOn: string | null; onOpen: (p: Product) => void; onTry: (p: Product) => void; onBuy: (p: Product) => void }) {
  return (
    <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-slate-50 border border-slate-100">
      <span className="text-2xl w-9 text-center">{p.icon}</span>
      <button onClick={() => onOpen(p)} className="flex-1 min-w-0 text-left">
        <div className="font-black text-sm text-slate-900 truncate">{p.name}</div>
        <div className="text-[11px] text-slate-500 truncate">{p.desc}</div>
        <div className="text-xs font-mono font-black text-emerald-600">{aed(p.price)}</div>
      </button>
      <div className="flex flex-col gap-1">
        {p.wearable && (
          <button onClick={() => onTry(p)} className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${tryingOn === p.id ? "bg-amber-400 text-slate-900" : "bg-white border border-slate-200 text-slate-700"}`}>
            {tryingOn === p.id ? "Take off" : "Try on"}
          </button>
        )}
        <button onClick={() => onBuy(p)} className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-black">
          {p.service ? (p.price ? "Book" : "Request") : "Buy"}
        </button>
      </div>
    </div>
  );
}

function Sheet({ title, subtitle, children, onBack, onClose }: { title: string; subtitle?: string; children: React.ReactNode; onBack?: () => void; onClose: () => void }) {
  return (
    <div className="absolute inset-x-0 bottom-0 sm:inset-auto sm:right-4 sm:top-20 sm:bottom-4 sm:w-[380px] z-40 pointer-events-auto">
      <div className="bg-white/95 backdrop-blur-xl sm:rounded-3xl rounded-t-3xl shadow-2xl border border-white max-h-[62vh] sm:max-h-full flex flex-col">
        <div className="flex items-start gap-2 p-4 pb-2">
          {onBack && <button onClick={onBack} className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center shrink-0" aria-label="Back"><ArrowLeft className="w-4 h-4" /></button>}
          <div className="flex-1 min-w-0">
            <h3 className="font-black text-slate-900 leading-tight">{title}</h3>
            {subtitle && <p className="text-[11px] text-slate-500">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center shrink-0" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="overflow-y-auto px-4 pb-4 space-y-2">{children}</div>
      </div>
    </div>
  );
}
