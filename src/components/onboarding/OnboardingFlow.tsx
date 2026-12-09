"use client";

import { pendingInvite } from "@/lib/invites";
import { sendVerification } from "@/lib/email";
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { 
  ArrowLeft, Shuffle, Check, Sparkles, Building, Briefcase, 
  Utensils, PartyPopper, Dumbbell, Smile, Moon, Sparkle, Trophy,
  Star, Heart, Shield, CheckCircle2, Home, Landmark, Camera,
  Bell, Download, Share, SquarePlus, Smartphone
} from "lucide-react";
import { AvatarCanvas, type AvatarLookProps } from "./AvatarCanvas";
import { BODY_TYPES, defaultBodyType } from "@/components/avatar/bodyShape";
import { ROSTER, defaultPreset } from "@/components/avatar/roster";
import { LookPicker } from "@/components/avatar/LookPicker";
import { createProfile, DEFAULT_BALANCE, useCitizen } from "@/lib/citizenStore";
import COL from "@/data/economy/cost-of-living.json";
import { guestShift } from "@/lib/firstDay";
import { claimGuestShift } from "./GuestShiftClaim";
import { BLUEPRINT, dailyBurn, runwayDays, saveBlueprint, type Blueprint } from "@/lib/lifeLoop";
import { cost } from "@/lib/prices";
import { GuideOverview } from "@/components/guide/HowItWorks";
import { MoveInWalk } from "@/components/onboarding/MoveInWalk";
import { clearSignupDraft, updateSignupDraft, useSignupDraft } from "@/lib/signupDraft";
import { ONBOARDING_STEPS, type OnboardingStep } from "@/lib/onboardingSteps";
import { clearPendingVenue } from "@/components/city/VenueDressCodeModal";
import { bookHotel, checkIn, HOTELS, hotelsIn } from "@/lib/hotels";
import { useServerHas } from "@/lib/serverReady";
import { Options as GraphicsOptions } from "@/components/settings/Graphics";
import { setQualitySetting, useQualitySetting, type QualitySetting, type Tier } from "@/lib/quality";
import { recommendedTier } from "@/lib/device";


const DEFAULT_LOOK: AvatarLookProps = { gender: "woman", preset: defaultPreset("woman"), bodyType: "Hourglass" };
// Two traits picked for you, so Personality is optional: change them or just continue (the review: make it optional).
const DEFAULT_TRAITS = ["Hustler", "Smooth Talker"];
const DEFAULT_DREAM = "Corporate Titan";
const DEFAULT_HOME = "studio";
const SHOW_SELFIE_SOON = false;
/** The homes shown first; the rest are one tap away ("Show all homes"). */
const FIRST_HOMES = ["bed_space", "studio", "one_bedroom"];
/** A metro card and a basic phone plan, added to rent for the runway shown on each home. */
// Metro card and prepaid phone at today's prices (lib/prices).
const BASE_MONTHLY = cost(350 + 75);
const HOME_TAGS: Record<string, { label: string; cls: string }> = {
  bed_space: { label: "Smart start · roommates", cls: "bg-blue-100 text-blue-700" },
  studio: { label: "Balanced (recommended)", cls: "bg-emerald-100 text-emerald-800 font-black" },
  one_bedroom: { label: "Comfortable", cls: "bg-slate-100 text-slate-700" },
  two_bedroom: { label: "Room to grow", cls: "bg-amber-100 text-amber-800" },
  duplex: { label: "Two floors", cls: "bg-amber-100 text-amber-800" },
  three_bedroom: { label: "Big spender", cls: "bg-purple-100 text-purple-700" },
  townhouse: { label: "Two floors · family", cls: "bg-purple-100 text-purple-700" },
  penthouse: { label: "Big spender", cls: "bg-purple-100 text-purple-700" },
  villa: { label: "Expat Trap ⚠️", cls: "bg-rose-100 text-rose-700" },
};

/** "I'll check into a hotel" (owner, 2026-12-09: residents and tourists): the hotels shown first, then all of them. */
const FIRST_HOTELS = ["address-downtown", "palace-downtown", "address-skyview", "grand-hyatt-dubai"];
const DEFAULT_NIGHTS = 3;

type Updater<T> = T | ((prev: T) => T);
const resolve = <T,>(u: Updater<T>, prev: T): T => (typeof u === "function" ? (u as (p: T) => T)(prev) : u);

export function OnboardingFlow({ step }: { step: OnboardingStep }) {
  const router = useRouter();
  const draft = useSignupDraft();
  const { isLoggedIn, hydrated, session } = useCitizen();
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [movedInto, setMovedInto] = useState<{ id: string; label: string } | null>(null);
  const [allHomes, setAllHomes] = useState(false);
  // Asked, not assumed (the review): post "@you just arrived" on Gram so other players can welcome you.
  const [announce, setAnnounce] = useState(true);
  // From the end of the walk until the next page is up (claiming a guest shift and loading home take seconds).
  const [leaving, setLeaving] = useState(false);
  // Graphics for this phone (owner, 2026-12-10: "before we even load the 3D, select the level of quality they want
  // for their battery"): asked when they tap Move in / Check in, before the home or room loads.
  const [graphicsStep, setGraphicsStep] = useState(false);
  const [graphicsDone, setGraphicsDone] = useState(false);
  const quality = useQualitySetting();
  const [recTier, setRecTier] = useState<Tier | null>(null);
  const [leaveLabel, setLeaveLabel] = useState("Opening your home…");
  const goIn = async () => {
    setLeaving(true);
    // Came from an invite: straight back to it, now that they're all set up.
    const pending = pendingInvite();
    if (pending) return router.push(`/i/${pending}`);
    // Worked a shift before signing up: it's paid now (once, by stars) and they're home with a job.
    if (guestShift()) {
      await claimGuestShift();
      return router.push("/home");
    }
    // Otherwise into their new home (owner, 2026-12-09): see it, decorate or move things (or keep it as it is),
    // set their goals, then the first job (app/home MoveInGuide → GoalSetup → /first-job).
    router.push("/home");
  };
  const currentStep = ONBOARDING_STEPS.indexOf(step) + 1; // 1: Look, 2: Personality, 3: Dream, 4: Your Dubai, 5: Home
  const setCurrentStep = (n: number) => router.push(`/onboarding/${ONBOARDING_STEPS[n - 1]}`);
  // From the draft, or — if the confirmation link opened elsewhere or user used Google OAuth — from the account itself.
  const meta = session?.meta as { username?: string; display_name?: string; full_name?: string; name?: string; preferred_username?: string; custom_claims?: { global_name?: string } } | undefined;
  // The draft only counts if it belongs to the account that's actually signed in.
  const draftMatches = !!draft?.account?.email && draft.account.email.toLowerCase() === session?.email?.toLowerCase();
  const fallbackName = meta?.display_name || meta?.full_name || meta?.name || meta?.custom_claims?.global_name || meta?.preferred_username || (session?.email ? session.email.split("@")[0] : "Citizen");
  const fallbackUsername = meta?.username || meta?.preferred_username || (session?.email ? session.email.split("@")[0].replace(/[^a-z0-9_]/gi, "").toLowerCase() : `citizen_${session?.userId.slice(0, 6)}`);
  const account = (draftMatches ? draft?.account : undefined) ?? (meta?.username ? { name: meta.display_name ?? meta.username, username: meta.username, email: session?.email } : (session ? { name: fallbackName, username: fallbackUsername, email: session?.email } : undefined));
  const username = account?.username || "citizen";

  // Every choice is saved to the sign-up draft, so a refresh on any step keeps it.
  const look = draft?.look ?? DEFAULT_LOOK;
  const setLook = (u: Updater<AvatarLookProps>) => updateSignupDraft((d) => ({ look: resolve(u, d.look ?? DEFAULT_LOOK) }));
  const selectedTraits = draft?.traits ?? DEFAULT_TRAITS;
  const setSelectedTraits = (u: Updater<string[]>) => updateSignupDraft((d) => ({ traits: resolve(u, d.traits ?? DEFAULT_TRAITS) }));
  const selectedDream = draft?.dream ?? DEFAULT_DREAM;
  const setSelectedDream = (dream: string) => updateSignupDraft({ dream });
  // The home step is the Blueprint housing choice (src/data/life/blueprint.json).
  const selectedHome = BLUEPRINT.housing.some((h) => h.id === draft?.home) ? draft!.home! : DEFAULT_HOME;
  const setSelectedHome = (home: string) => updateSignupDraft({ home });
  // Or a hotel: a visitor checks into a room (the Standard room unless they pick a suite) for a few nights.
  const dubaiHotels = hotelsIn("dubai");
  const firstHotels = FIRST_HOTELS.filter((id) => dubaiHotels.some((h) => h.id === id));
  const hotelChoice = draft?.hotel;
  // Only once the database has the Standard room and tourist goals (lib/serverReady).
  const touristReady = useServerHas("tourist");
  const atHotel = touristReady && !!hotelChoice?.on;
  const selectedHotel = dubaiHotels.find((h) => h.id === hotelChoice?.place) ?? dubaiHotels.find((h) => h.id === firstHotels[0]) ?? dubaiHotels[0];
  const selectedRoom = HOTELS.suites.find((r) => r.id === hotelChoice?.suite) ?? HOTELS.suites[0];
  const selectedNights = (HOTELS.nights as number[]).includes(hotelChoice?.nights ?? 0) ? hotelChoice!.nights! : DEFAULT_NIGHTS;
  const setHotel = (h: Partial<NonNullable<typeof hotelChoice>>) => updateSignupDraft((d) => ({ hotel: { on: true, ...d.hotel, ...h } }));
  const [allHotels, setAllHotels] = useState(false);
  const hotelTotal = selectedRoom.perNight * selectedNights;

  // Onboarding needs a signed-in account without a profile yet. Finished citizens go home;
  // unconfirmed sign-ups wait for their email; skipping past an unfinished personality step goes back.
  useEffect(() => {
    // Moving in and the app step finish first (they go home themselves).
    if (!hydrated || finishing || movedInto) return;
    if (isLoggedIn) router.replace("/home");
    else if (!session) router.replace(draft?.account ? "/?signup=true&confirm=email" : "/?signup=true");
    else if (currentStep > 2 && (draft?.traits ?? DEFAULT_TRAITS).length !== 2) router.replace("/onboarding/personality");
  }, [draft, hydrated, session, isLoggedIn, finishing, movedInto, currentStep, router]);

  const chooseGender = (gender: "woman" | "man") =>
    setLook((prev) => prev.gender === gender ? prev : { gender, preset: defaultPreset(gender), bodyType: defaultBodyType(gender) });

  // Randomize look: a random citizen and body type
  const handleRandomize = () => {
    const pick = ROSTER[Math.floor(Math.random() * ROSTER.length)];
    const types = BODY_TYPES[pick.gender];
    setLook({ gender: pick.gender, preset: pick.id, bodyType: types[Math.floor(Math.random() * types.length)] });
  };

  const handleTraitToggle = (trait: string) => {
    if (selectedTraits.includes(trait)) {
      setSelectedTraits(prev => prev.filter(t => t !== trait));
    } else {
      if (selectedTraits.length < 2) {
        setSelectedTraits(prev => [...prev, trait]);
      } else {
        setSelectedTraits([selectedTraits[1], trait]);
      }
    }
  };

  // A visitor: the account, then the room booked and checked into, then up to the room (no walk into a home).
  const handleCheckIntoHotel = async () => {
    if (!account || !selectedHotel) return;
    setFinishing(true);
    setFinishError(null);
    const result = await createProfile({
      username: account.username,
      name: account.name,
      balance: 50000,
      game: { look, traits: selectedTraits, dream: selectedDream, home: `${selectedRoom.name}, ${selectedHotel.name}`, arrivedAs: "tourist", arrivalPost: announce },
    });
    if (!result.ok) {
      setFinishing(false);
      setFinishError(result.error);
      return;
    }
    void sendVerification();
    const booked = await bookHotel(selectedHotel.id, selectedHotel.name, selectedRoom.id, selectedNights);
    if (booked.data) await checkIn(booked.data);
    clearSignupDraft();
    clearPendingVenue();
    setLeaveLabel("Checking you in…");
    setLeaving(true);
    // An invite waits for nobody; otherwise up to the room (or the hotels, if the booking didn't go through).
    const pending = pendingInvite();
    if (pending) return router.push(`/i/${pending}`);
    router.push(booked.data ? `/hotel/${booked.data}?first=1` : "/hotels");
  };

  const handleFinishOnboarding = async () => {
    if (!graphicsDone) { setRecTier(recommendedTier()); setGraphicsStep(true); return; }
    if (atHotel) return handleCheckIntoHotel();
    return finishResident();
  };
  /** Picked (or Auto): on to the home, or the room, with that level. */
  const graphicsChosen = (q: QualitySetting) => {
    setQualitySetting(q);
    setGraphicsStep(false);
    setGraphicsDone(true);
    setTimeout(() => void (atHotel ? handleCheckIntoHotel() : finishResident()), 0);
  };
  const finishResident = async () => {
    if (!account) return;
    setFinishing(true);
    setFinishError(null);
    const home = BLUEPRINT.housing.find((h) => h.id === selectedHome) ?? BLUEPRINT.housing[1];
    // Everyone arrives with AED 50,000 (design spec, Act I); the home choice sets the Blueprint, not the cash.
    const result = await createProfile({
      username: account.username,
      name: account.name,
      balance: 50000,
      game: { look, traits: selectedTraits, dream: selectedDream, home: `${home.label}, ${home.area.split(" · ")[0]}`, decorFirst: true, arrivedAs: "resident", arrivalPost: announce },
    });
    if (!result.ok) {
      setFinishing(false);
      setFinishError(result.error);
      return;
    }
    await saveBlueprint({ ...(BLUEPRINT.default as Blueprint), housing: home.id });
    // Play starts right away; the verification link arrives by email (needed for prizes and invite rewards).
    void sendVerification();
    clearSignupDraft();
    clearPendingVenue();
    setFinishing(false);
    setMovedInto({ id: home.id, label: home.label });
    // Where they go next loads during the walk, so there's no wait after it.
    router.prefetch("/home");
  };

  const stepTitles = ["Look", "Personality", "Dream", "Your Dubai", "Home"];

  return (
    <div className="fixed inset-0 z-50 bg-[#e2e8f0] flex flex-col font-sans select-none overflow-hidden">
      {/* Top Navigation Bar */}
      <div className="h-14 sm:h-16 px-4 sm:px-8 flex items-center justify-between border-b border-slate-200 bg-white/90 backdrop-blur-md shrink-0">
        <button
          onClick={() => {
            if (currentStep > 1) setCurrentStep(currentStep - 1);
            else router.push("/?signup=true");
          }}
          className="w-9 h-9 flex items-center justify-center rounded-full bg-slate-100 hover:bg-slate-200 transition-colors text-slate-700 active:scale-95"
          aria-label="Back"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        {/* Center: Step Name & Progress Dots */}
        <div className="flex flex-col items-center">
          <span className="text-sm font-black text-slate-900 tracking-tight">
            {stepTitles[currentStep - 1]}
          </span>
          <div className="flex items-center gap-1.5 mt-1">
            {[1, 2, 3, 4, 5].map((s) => (
              <div
                key={s}
                className={`h-1 rounded-full transition-all duration-300 ${
                  s === currentStep
                    ? "w-6 bg-emerald-500"
                    : s < currentStep
                    ? "w-3 bg-emerald-400"
                    : "w-3 bg-slate-200"
                }`}
              />
            ))}
          </div>
        </div>

        {/* Right Action: Randomizer & Next Button */}
        <div className="flex items-center gap-2">
          {currentStep === 1 && (
            <button
              onClick={handleRandomize}
              className="w-9 h-9 flex items-center justify-center rounded-full bg-slate-100 hover:bg-slate-200 transition-colors text-slate-700 active:scale-95"
              title="Randomize look"
            >
              <Shuffle className="w-4 h-4" />
            </button>
          )}

          <button
            onClick={() => {
              if (currentStep < 5) setCurrentStep(currentStep + 1);
              else void handleFinishOnboarding();
            }}
            disabled={(currentStep === 2 && selectedTraits.length !== 2) || (currentStep === 5 && (finishing || (atHotel && (!selectedHotel || hotelTotal > DEFAULT_BALANCE))))}
            className="px-4 py-1.5 rounded-full bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white font-bold text-xs sm:text-sm transition-all shadow-sm active:scale-95"
          >
            {currentStep === 5 ? (atHotel ? "Check in" : "Move in") : "Next"}
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      {/* Phones: one scrolling column (preview, then the step). Larger screens: side by side. */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden overscroll-contain relative">
        {/* Left: 3D Avatar Preview with pedestal (phones: only while choosing the look) */}
        <div className={`w-full md:w-1/2 h-[38vh] shrink-0 md:h-full relative bg-gradient-to-b from-blue-50/50 via-slate-100 to-slate-200 items-center justify-center overflow-hidden ${currentStep === 1 ? "flex" : "hidden md:flex"}`}>
          <AvatarCanvas look={look} />
        </div>

        {/* Right: Step Customization Panel */}
        <div className="w-full md:w-1/2 flex-none md:flex-1 md:h-full bg-white p-4 sm:p-6 md:overflow-y-auto shadow-2xl md:shadow-none border-t md:border-t-0 md:border-l border-slate-200">
          <div className="max-w-md mx-auto space-y-6 pb-24 md:pb-8">

            {/* STEP 1: LOOK */}
            {currentStep === 1 && (
              <>
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-black text-sm text-slate-900">@{username}</span>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-400">your name in the game</span>
                </div>

                {/* Body Gender */}
                <div>
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block mb-2">Body</label>
                  <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-2xl">
                    {(["woman", "man"] as const).map((g) => (
                      <button
                        key={g}
                        onClick={() => chooseGender(g)}
                        className={`py-2 text-xs font-black rounded-xl transition-all ${
                          look.gender === g ? "bg-slate-900 text-white shadow-md" : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {g === "woman" ? "Woman" : "Man"}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Selfie avatars are coming soon: hidden until they work (the review: no "coming soon" in the first minute). */}
                {SHOW_SELFIE_SOON && <div className="flex items-center gap-3 p-3 rounded-2xl border border-slate-200 bg-slate-50 opacity-70" aria-disabled="true">
                  <span className="w-10 h-10 rounded-full bg-slate-300 text-white flex items-center justify-center shrink-0"><Camera className="w-4 h-4" /></span>
                  <div className="flex-1 min-w-0">
                    <div className="font-black text-sm text-slate-600">Avatar from a selfie</div>
                    <div className="text-[11px] text-slate-500">Choose a ready-made citizen below for now.</div>
                  </div>
                  <span className="shrink-0 text-[10px] font-black uppercase tracking-wider text-amber-800 bg-amber-100 px-2 py-1 rounded-full">Coming soon</span>
                </div>}

                {/* Ready-made citizens: a face, and any outfit */}
                <div>
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block mb-2">
                    Your citizen
                  </label>
                  <LookPicker look={look} onChange={setLook} />
                </div>

                {/* Body type (ready-made citizens only; selfie avatars keep the body from your photos) */}
                {!look.custom && (
                  <div>
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block mb-2">Body type</label>
                    <div className="flex flex-wrap gap-1.5">
                      {BODY_TYPES[look.gender].map(type => (
                        <button
                          key={type}
                          onClick={() => setLook(prev => ({ ...prev, bodyType: type }))}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all ${
                            (look.bodyType ?? defaultBodyType(look.gender)) === type
                              ? "bg-slate-900 text-white shadow-sm"
                              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                          }`}
                        >
                          {type}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  onClick={() => setCurrentStep(2)}
                  className="w-full py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white font-black text-sm shadow-md transition-all active:scale-98"
                >
                  Continue
                </button>

              </>
            )}

            {/* STEP 2: PERSONALITY */}
            {currentStep === 2 && (
              <>
                <div>
                  <h2 className="text-base font-black text-slate-900">
                    Choose 2 traits for @{username}.
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {draft?.traits ? `Selected: ${selectedTraits.length} / 2` : "We picked 2 for you. Change them if you like, or just continue: you can change them later."}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { id: "Hustler", icon: "💼", title: "Hustler", desc: "Sees money everywhere. Hustle skill grows faster and bosses notice." },
                    { id: "Foodie", icon: "🍲", title: "Foodie", desc: "Lives for fine dining & shawarma. Learns cooking fast and food is extra enjoyable." },
                    { id: "Luxury Spirit", icon: "🎉", title: "Luxury Spirit", desc: "Always ready to celebrate. Parties and nightlife hit different, gets bored quicker." },
                    { id: "Gym Rat", icon: "💪", title: "Gym Rat", desc: "Leg day every day. Fitness grows fast and workouts feel good." },
                    { id: "Smooth Talker", icon: "😇", title: "Smooth Talker", desc: "Mouth sweet like honey. Charisma grows fast and socials land better." },
                    { id: "Zen / Chill", icon: "😴", title: "Zen / Chill", desc: "Why rush when you can relax? Energy lasts longer, stress stays low." },
                    { id: "Clean Living", icon: "🧼", title: "Clean Living", desc: "Always fresh. Hygiene drops slower than others." },
                    { id: "Night Crawler", icon: "🌙", title: "Night Crawler", desc: "Dubai never sleeps, neither do you. Loves nightlife." },
                  ].map(trait => {
                    const isSelected = selectedTraits.includes(trait.id);
                    return (
                      <button
                        key={trait.id}
                        onClick={() => handleTraitToggle(trait.id)}
                        className={`text-left p-3 rounded-2xl border-2 transition-all flex flex-col justify-between ${
                          isSelected
                            ? "border-emerald-500 bg-emerald-50/60 shadow-md ring-2 ring-emerald-500/20"
                            : "border-slate-100 bg-slate-50 hover:bg-slate-100/80"
                        }`}
                      >
                        <div>
                          <span className="text-2xl mb-1.5 block">{trait.icon}</span>
                          <span className="font-black text-xs text-slate-900 block">{trait.title}</span>
                          <p className="text-[10px] text-slate-500 leading-snug mt-1">{trait.desc}</p>
                        </div>
                        {isSelected && (
                          <div className="self-end mt-2 w-4 h-4 rounded-full bg-emerald-500 text-white flex items-center justify-center">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                <button
                  onClick={() => setCurrentStep(3)}
                  disabled={selectedTraits.length !== 2}
                  className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 active:scale-98 text-white font-black text-sm rounded-2xl shadow-lg transition-all"
                >
                  {selectedTraits.length === 2 ? "Continue" : `Choose ${2 - selectedTraits.length} more`}
                </button>
              </>
            )}

            {/* STEP 3: DREAM */}
            {currentStep === 3 && (
              <>
                <div>
                  <h2 className="text-base font-black text-slate-900">
                    What's @{username}'s big dream?
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Your ultimate life ambition in Dubai.
                  </p>
                </div>

                <div className="space-y-2.5">
                  {[
                    { id: "Corporate Titan", icon: "👔", title: "Corporate Titan", desc: "Reach the top level of any executive career." },
                    { id: "Palm Landlord", icon: "🏰", title: "Palm Landlord", desc: "Build a net worth of AED 5,000,000 in luxury real estate." },
                    { id: "Global Superstar", icon: "🎤", title: "Global Superstar", desc: "Max out Fame and Social skills (Level 10)." },
                    { id: "City Connector", icon: "🤝", title: "City Connector", desc: "Become best friends with 10 influential citizens." },
                    { id: "Tech Unicorn", icon: "🦄", title: "Tech Unicorn Founder", desc: "Get your startup funded at DIFC / Future District." },
                  ].map(dream => {
                    const isSelected = selectedDream === dream.id;
                    return (
                      <button
                        key={dream.id}
                        onClick={() => setSelectedDream(dream.id)}
                        className={`w-full text-left p-3.5 rounded-2xl border-2 transition-all flex items-center justify-between ${
                          isSelected
                            ? "border-emerald-500 bg-emerald-50/50 shadow-md ring-2 ring-emerald-500/20"
                            : "border-slate-100 bg-slate-50 hover:bg-slate-100/80"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-2xl">{dream.icon}</span>
                          <div>
                            <span className="font-black text-xs sm:text-sm text-slate-900 block">{dream.title}</span>
                            <span className="text-[11px] text-slate-500 mt-0.5 block">{dream.desc}</span>
                          </div>
                        </div>
                        {isSelected && (
                          <div className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                <button
                  onClick={() => setCurrentStep(4)}
                  className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-600 active:scale-98 text-white font-black text-sm rounded-2xl shadow-lg transition-all"
                >
                  Continue
                </button>
              </>
            )}

            {/* STEP 4: YOUR DUBAI — the visa ladder, money, jobs, learning, scams, friends and the tournament */}
            {currentStep === 4 && (
              <>
                <div>
                  <h2 className="text-base font-black text-slate-900">Welcome to Dubai, @{username}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    You land with AED 50,000 and a <b>30-day visit visa</b>. Study, work and build your way up to a 10-year Golden Visa.
                  </p>
                </div>
                {/* Plain, not folded (owner, 2026-12-09). Invite links still credit the friend by themselves (dl_ref). */}
                <div>
                  <h3 className="text-sm font-black text-slate-700 mb-2">What can I do in Dubai?</h3>
                  <GuideOverview />
                </div>
                <button
                  onClick={() => setCurrentStep(5)}
                  className="w-full py-4 bg-emerald-500 hover:bg-emerald-600 active:scale-98 text-white font-black text-base rounded-2xl shadow-xl transition-all"
                >
                  Choose where you&apos;ll stay
                </button>
              </>
            )}

            {/* STEP 5: HOME = the Blueprint housing choice (design spec section 5.1) */}
            {currentStep === 5 && (
              <>
                <div>
                  <h2 className="text-base font-black text-slate-900">
                    {atHotel ? `Where will @${username} stay?` : `Where will @${username} live?`}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {atHotel
                      ? `Everyone arrives with AED ${DEFAULT_BALANCE.toLocaleString("en-US")}. Visitors stay in a hotel and spend their days on fun: shopping, parties, yachts and the sights. You can move into a home later.`
                      : `Everyone arrives with AED ${DEFAULT_BALANCE.toLocaleString("en-US")}. Rent and living costs are taken each morning at 09:00 GST on days you play. You can change this later in your Blueprint.`}
                  </p>
                </div>

                {/* Living here or visiting (owner, 2026-12-09): a home, or "I'll check into a hotel". */}
                {touristReady && <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Living here or visiting">
                  <button role="radio" aria-checked={!atHotel} onClick={() => updateSignupDraft((d) => ({ hotel: { ...d.hotel, on: false } }))}
                    className={`rounded-2xl p-3 text-left border-2 transition-all ${!atHotel ? "border-emerald-500 bg-emerald-50/60" : "border-slate-100 bg-slate-50"}`}>
                    <span className="block text-xl">🏠</span>
                    <span className="block font-black text-sm text-slate-900">I&apos;m moving here</span>
                    <span className="block text-[11px] text-slate-500 leading-snug">Rent a home, get a job</span>
                  </button>
                  <button role="radio" aria-checked={atHotel} onClick={() => setHotel({ on: true })}
                    className={`rounded-2xl p-3 text-left border-2 transition-all ${atHotel ? "border-amber-500 bg-amber-50/60" : "border-slate-100 bg-slate-50"}`}>
                    <span className="block text-xl">🏨</span>
                    <span className="block font-black text-sm text-slate-900">I&apos;ll check into a hotel</span>
                    <span className="block text-[11px] text-slate-500 leading-snug">Visit, shop and party</span>
                  </button>
                </div>}

                {atHotel && (
                  <div className="space-y-2.5">
                    {dubaiHotels.filter((h) => allHotels || firstHotels.includes(h.id) || h.id === selectedHotel?.id).map((h) => {
                      const on = h.id === selectedHotel?.id;
                      return (
                        <button key={h.id} onClick={() => setHotel({ place: h.id })}
                          className={`w-full text-left p-3 rounded-2xl border-2 transition-all flex items-start gap-2.5 ${on ? "border-amber-500 bg-amber-50/50 shadow-md" : "border-slate-100 bg-slate-50 hover:bg-slate-100/80"}`}>
                          <span className="text-xl">🏨</span>
                          <span className="flex-1 min-w-0">
                            <span className="block font-black text-xs sm:text-sm text-slate-900">{h.name}</span>
                            <span className="block text-[11px] text-slate-500 leading-snug line-clamp-2">{h.blurb}</span>
                          </span>
                          {on && <Check className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />}
                        </button>
                      );
                    })}
                    {!allHotels && dubaiHotels.length > firstHotels.length && <button onClick={() => setAllHotels(true)} className="w-full py-2.5 rounded-2xl text-sm font-bold text-amber-700 bg-amber-50">Show all {dubaiHotels.length} hotels</button>}

                    <p className="text-xs font-black uppercase tracking-wider text-slate-500 pt-1">Your room</p>
                    {HOTELS.suites.map((r) => {
                      const on = r.id === selectedRoom.id;
                      return (
                        <button key={r.id} onClick={() => setHotel({ suite: r.id })}
                          className={`w-full text-left p-3 rounded-2xl border-2 transition-all ${on ? "border-amber-500 bg-amber-50/50" : "border-slate-100 bg-slate-50"}`}>
                          <span className="flex items-center gap-2">
                            <span className="text-lg">{r.icon}</span>
                            <span className="flex-1 font-black text-xs sm:text-sm text-slate-900">{r.name}</span>
                            <span className="font-black text-xs text-amber-700">AED {r.perNight.toLocaleString()}<span className="text-[10px] text-slate-500"> /night</span></span>
                          </span>
                          {on && <span className="block text-[11px] text-slate-500 leading-snug mt-1 pl-7">{r.blurb}</span>}
                        </button>
                      );
                    })}
                    <div className="flex items-center gap-2 pt-1">
                      <p className="text-xs font-black uppercase tracking-wider text-slate-500">Nights</p>
                      {HOTELS.nights.map((n) => <button key={n} onClick={() => setHotel({ nights: n })} className={`w-11 h-10 rounded-xl font-black text-sm ${selectedNights === n ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700"}`}>{n}</button>)}
                    </div>
                    <p className={`text-xs font-bold rounded-xl px-3 py-2 ${hotelTotal > DEFAULT_BALANCE ? "bg-rose-50 text-rose-700" : "bg-slate-50 text-slate-600"}`}>
                      {hotelTotal > DEFAULT_BALANCE
                        ? `That's AED ${hotelTotal.toLocaleString()}: more than the AED ${DEFAULT_BALANCE.toLocaleString("en-US")} you arrive with. Pick fewer nights or another room.`
                        : `AED ${hotelTotal.toLocaleString()} for ${selectedNights} night${selectedNights === 1 ? "" : "s"}, paid when you check in. You'll have AED ${(DEFAULT_BALANCE - hotelTotal).toLocaleString()} left to enjoy Dubai.`}
                    </p>
                  </div>
                )}

                {!atHotel && <div className="space-y-2.5">
                  {BLUEPRINT.housing.filter((h) => allHomes || FIRST_HOMES.includes(h.id) || h.id === selectedHome).map((h) => {
                    const tag = HOME_TAGS[h.id] ?? { label: "Your choice", cls: "bg-slate-100 text-slate-700" };
                    const monthly = h.monthly + BASE_MONTHLY;
                    // A day's cost as the wallet shows it: the Blueprint plus the household bill (lib/lifeLoop runwayDays).
                    const daily = dailyBurn(monthly) + COL.bills.household;
                    const runway = runwayDays(DEFAULT_BALANCE, dailyBurn(monthly));
                    const isSelected = selectedHome === h.id;
                    return (
                      <button
                        key={h.id}
                        onClick={() => setSelectedHome(h.id)}
                        className={`w-full text-left p-3.5 rounded-2xl border-2 transition-all flex flex-col justify-between ${
                          isSelected
                            ? "border-emerald-500 bg-emerald-50/50 shadow-md ring-2 ring-emerald-500/20"
                            : "border-slate-100 bg-slate-50 hover:bg-slate-100/80"
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1 gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xl">{h.icon}</span>
                            <span className="font-black text-xs sm:text-sm text-slate-900">{h.label}</span>
                          </div>
                          <span className={`shrink-0 text-[9px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${tag.cls}`}>{tag.label}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 leading-snug pl-7 mb-2">{h.area}</p>
                        <div className="flex items-center justify-between pl-7 pt-2 border-t border-slate-200/50 text-[10px] sm:text-xs font-black">
                          <span className="text-slate-600">AED {h.monthly.toLocaleString()}/month · AED {daily.toLocaleString()}/day living</span>
                          <span className={runway < 45 ? "text-rose-600" : "text-emerald-700"}>Lasts {runway} days</span>
                        </div>
                      </button>
                    );
                  })}
                  {!allHomes && <button onClick={() => setAllHomes(true)} className="w-full py-2.5 rounded-2xl text-sm font-bold text-emerald-700 bg-emerald-50">Show all {BLUEPRINT.housing.length} homes</button>}
                </div>}
                {!atHotel && <p className="text-[11px] text-slate-500 text-center">&ldquo;Lasts&rdquo; = how long AED {DEFAULT_BALANCE.toLocaleString("en-US")} covers rent, a metro card, a basic phone plan and household bills with no income. Sustainability before luxury.</p>}

                <label className="flex items-start gap-3 rounded-2xl bg-slate-50 border border-slate-200 p-3 cursor-pointer">
                  <input type="checkbox" checked={announce} onChange={(e) => setAnnounce(e.target.checked)} className="mt-0.5 w-5 h-5 accent-emerald-600 shrink-0" />
                  <span className="text-xs text-slate-600"><b className="text-slate-900">Tell Dubai you&apos;ve arrived.</b> Posts &ldquo;@{username} just arrived in Dubai&rdquo; on Gram, so other players can welcome you and follow you.</span>
                </label>
                {finishError && <p role="alert" className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{finishError}</p>}
                <button
                  onClick={handleFinishOnboarding}
                  disabled={finishing || (atHotel && (!selectedHotel || hotelTotal > DEFAULT_BALANCE))}
                  className="w-full py-4 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 active:scale-98 text-white font-black text-base rounded-2xl shadow-xl transition-all flex items-center justify-center gap-2"
                >
                  {finishing ? <span className="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin" aria-hidden /> : <Sparkles className="w-4 h-4" />}
                  <span>{atHotel ? (finishing ? "Checking in…" : `Check in · AED ${hotelTotal.toLocaleString()}`) : finishing ? "Moving in…" : "Move in"}</span>
                </button>
              </>
            )}

          </div>
        </div>
      </div>
      {graphicsStep && (
        <div className="fixed inset-0 z-[210] bg-slate-950/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Choose your graphics">
          <div className="w-full sm:max-w-md rounded-[2rem] bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3 max-h-[92dvh] overflow-y-auto">
            <div className="text-center">
              <p className="text-4xl">📱</p>
              <h2 className="text-xl font-black text-slate-900">How should Dubai look on your phone?</h2>
              <p className="text-sm text-slate-500">Your {atHotel ? "room" : "home"} and the city are in 3D. Pick what suits your phone and battery: High looks sharpest, Low saves the most battery. Change it any time in Settings.</p>
            </div>
            <GraphicsOptions value={quality} recommended={recTier} onPick={graphicsChosen} />
            <button onClick={() => graphicsChosen("auto")} className="w-full text-xs font-bold text-slate-400">Let the game decide (Auto)</button>
          </div>
        </div>
      )}
      {/* Gone once it's over (leaving): its white fade used to stay over the "Opening your home" screen. */}
      {movedInto && !leaving && (
        <MoveInWalk
          look={look}
          homeId={movedInto.id}
          homeLabel={movedInto.label}
          onDone={() => {
            // Through the door and into the house (owner, 2026-12-09). The app and notifications step comes later:
            // the map asks on the first visit (ExploreAppSetup), so the house is what they see after the door.
            void goIn();
          }}
        />
      )}
      {leaving && (
        <div className="fixed inset-0 z-[200] bg-stone-100 flex flex-col items-center justify-center gap-3 text-slate-700" role="status" aria-live="polite">
          <span className="w-10 h-10 rounded-full border-4 border-emerald-200 border-t-emerald-600 animate-spin" aria-hidden />
          <span className="font-bold">{leaveLabel}</span>
        </div>
      )}
    </div>
  );
}
