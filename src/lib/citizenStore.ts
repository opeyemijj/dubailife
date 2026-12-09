"use client";

// Single source of truth for the signed-in citizen.
// Identity comes from Supabase Auth; the profile (name, wallet, game state) from public.profiles.
// The wallet is authoritative on the server: spending updates the screen at once and is
// confirmed by the adjust_balance function, which can never let it go below zero.

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { AvatarLookProps } from "@/components/avatar/roster";
import { withHomeItems, getHousingTierFromText, type HomeStyle, type HousingTier, type OwnedFurniture, type Placement } from "@/lib/furniture";
import type { Accessory } from "@/lib/city/types";
import { supabase } from "@/lib/supabase/client";
import type { LifeState } from "@/lib/life";
import { popupsActive } from "@/lib/popups";
import { ONBOARDING_STEPS } from "@/lib/onboardingSteps";

export interface InventoryItem {
  uid: string;
  productId: string;
  storeId: string;
  name: string;
  price: number;
  boughtAt: string;
  icon?: string;
  /** Accessory kind if it can be worn on the avatar. */
  wearable?: Accessory;
  /** Tickets and bookings rather than objects. */
  service?: boolean;
}

export interface CitizenJob {
  storeId: string;
  storeName: string;
  role: string;
  wage: number; // AED per shift
  lastShiftAt?: string;
}

export type NeedKey = "hunger" | "energy" | "fun" | "social" | "hygiene" | "bladder";
export type Needs = Record<NeedKey, number>;
export const DEFAULT_NEEDS: Needs = { hunger: 92, energy: 85, fun: 80, social: 65, hygiene: 90, bladder: 88 };

export interface EnrolledCourseState {
  enrolledAt: string;
  completedLessons: number[];
  lastStudiedAt?: string;
  examScore?: number;
  examPassed?: boolean;
  graduatedAt?: string;
  honors?: "Pass" | "Cum Laude" | "Magna Cum Laude" | "Summa Cum Laude";
}

export interface CitizenAcademic {
  enrolled: Record<string, EnrolledCourseState>;
  diplomas: string[];
  degrees: string[];
  activeBuffs: string[];
}

export interface Citizen {
  id: string;
  name: string;
  username: string;
  email?: string;
  look?: AvatarLookProps;
  traits?: string[];
  dream?: string;
  home?: string;
  /** Chosen when moving in: post "just arrived" on Gram so players can welcome you (the database's feed_on_arrival). */
  arrivalPost?: boolean;
  /** Currently selected flat ID from `flats` (owned or rented) when at /home. */
  activeFlatId?: string;
  balance: number;
  furniture?: OwnedFurniture[];
  /** Floor, wall paint and panelling chosen for each home (absent: as the home came). */
  homeStyle?: Partial<Record<HousingTier, HomeStyle>>;
  /** Groceries at home, used by the kitchen and bathroom (src/data/home/fixtures.json). */
  pantry?: Record<string, number>;
  inventory?: InventoryItem[];
  /** Accessory product ids currently worn on the avatar. */
  worn?: string[];
  job?: CitizenJob;
  /** Wellbeing meters, 0–100. */
  needs?: Partial<Needs>;
  /** Venues visited ("placeId/venueId"), for the profile. */
  visited?: string[];
  /** Academic progress, degrees, diplomas, and unlocked superpowers. */
  academic?: CitizenAcademic;
  /** Skills, wishes, ✨ points and perks (see lib/life). */
  life?: Partial<LifeState>;
  /** Body stats built at the gym: strength, stamina, flexibility (see lib/body). */
  body?: { strength: number; stamina: number; flexibility: number; lastTrained?: string };
  /** Last place on the city map (world units), so travel continues across pages. */
  location?: { x: number; y: number; placeId?: string; /** Which city's map (absent: Dubai, see lib/city/cities). */ city?: "dubai" | "abu-dhabi" | "doha" };
  createdAt: string;
  /** Just signed up: making their home theirs comes first, then their goals. */
  decorFirst?: boolean;
  /** Chose "I'll check into a hotel" when signing up (a visitor): their goals open on the tourist ones. */
  arrivedAs?: "resident" | "tourist";
}

/** Fields the client may save into profiles.citizen (identity and wallet live in their own columns). */
type GameState = Omit<Citizen, "id" | "name" | "username" | "email" | "balance" | "createdAt">;

export interface CitizenState {
  citizen: Citizen | null;
  isLoggedIn: boolean;
  /** False until the auth session (and profile) have been checked. */
  hydrated: boolean;
  /** Signed in with Supabase but hasn't finished onboarding (no profile yet). */
  needsOnboarding: boolean;
  session: { userId: string; email?: string; meta: Record<string, unknown> } | null;
}

export const DEFAULT_BALANCE = 50000;

const SERVER_STATE: CitizenState = { citizen: null, isLoggedIn: false, hydrated: false, needsOnboarding: false, session: null };

let state: CitizenState = SERVER_STATE;
let started = false;
// Set by signOut so protected pages send the user home instead of to the sign-up modal.
let signedOutOnPurpose = false;
const listeners = new Set<() => void>();

// Every open copy of the app (other tabs, and pages opened inside the in-game phone) shares the citizen:
// each change made here is sent to the others, so a stale copy never saves over a newer one. Only real edits are
// sent, stamped with when they were made, and a copy older than this tab's own last edit is ignored. (Re-sending
// the whole citizen on every refresh let a forgotten tab, e.g. the one the confirmation email opened, put back an
// old copy: "First, make this place yours" came back after "I'm fine with my house as it is", the re-test 2026-12-09.)
const sync = typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("dubai-citizen") : null;
let editedAt = 0;
if (sync) sync.onmessage = (e: MessageEvent<{ citizen: Citizen; at: number }>) => {
  const { citizen, at } = e.data ?? {};
  if (!state.citizen || !citizen || citizen.id !== state.citizen.id || !(at > editedAt)) return;
  editedAt = at;
  setState({ ...state, citizen: { ...citizen, balance: state.citizen.balance } });
};

function setState(next: CitizenState) {
  state = next;
  listeners.forEach((l) => l());
}

/** A change made in this tab: shown at once and sent to the app's other open copies. */
function edit(citizen: Citizen) {
  editedAt = Date.now();
  setState({ ...state, citizen });
  sync?.postMessage({ citizen, at: editedAt });
}

// Keys the database writes into the game state itself (claim_first_shift, push subscriptions): always taken from
// the server, so a copy loaded before they were written doesn't save over them.
const SERVER_KEYS = ["firstShift", "push_subscriptions"] as const;

interface ProfileRow {
  id: string;
  username: string;
  display_name: string;
  balance: number | string;
  citizen: GameState | null;
  created_at: string;
}

function toCitizen(row: ProfileRow, email?: string): Citizen {
  return { ...(row.citizen ?? {}), id: row.id, name: row.display_name, username: row.username, email, balance: Number(row.balance), createdAt: row.created_at };
}

async function loadSession() {
  const { data } = await supabase().auth.getSession();
  const user = data.session?.user;
  if (!user) {
    setState({ citizen: null, isLoggedIn: false, hydrated: true, needsOnboarding: false, session: null });
    return;
  }
  const session = { userId: user.id, email: user.email, meta: user.user_metadata ?? {} };
  const { data: row } = await supabase().from("profiles").select("id, username, display_name, balance, citizen, created_at").eq("id", user.id).maybeSingle();
  if (!row) {
    setState({ citizen: null, isLoggedIn: false, hydrated: true, needsOnboarding: true, session });
    return;
  }
  signedOutOnPurpose = false;
  // This device has had an account: a signed-out visit to a page asks them to log in (not to sign up).
  try { localStorage.setItem(HAD_ACCOUNT, "1"); } catch { /* storage blocked */ }
  const fresh = toCitizen(row as ProfileRow, user.email);
  // Re-reading the same account (e.g. after a purchase) only refreshes server-owned fields; local game
  // state may hold changes that haven't been saved yet and must not be rolled back.
  const current = state.citizen;
  const server = Object.fromEntries(SERVER_KEYS.filter((k) => k in fresh).map((k) => [k, (fresh as unknown as Record<string, unknown>)[k]]));
  const citizen = current && current.id === fresh.id ? { ...current, ...server, balance: fresh.balance, name: fresh.name, username: fresh.username } : fresh;
  setState({ citizen, isLoggedIn: true, hydrated: true, needsOnboarding: false, session });
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  loadSession();
  supabase().auth.onAuthStateChange((event) => {
    if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") loadSession();
  });
}

function getSnapshot(): CitizenState {
  start();
  return state;
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCitizen(): CitizenState {
  return useSyncExternalStore(subscribe, getSnapshot, () => SERVER_STATE);
}

/** Like useCitizen, but sends signed-out visitors directly to the log-in popup. */
/** Set once an account has been signed in on this device. */
const HAD_ACCOUNT = "dl_had_account";

/** For pages that need an account. Signed up but not finished: back to onboarding. Signed out: log in if this
 *  device has had an account, otherwise sign up (a newcomer from a shared link has no account to log in to), or
 *  the landing page after logging out on purpose. */
export function useRequireCitizen(): CitizenState {
  const router = useRouter();
  const current = useCitizen();
  useEffect(() => {
    if (!current.hydrated || current.isLoggedIn) return;
    if (current.needsOnboarding) { router.replace(`/onboarding/${ONBOARDING_STEPS[0]}`); return; }
    let had = false;
    try { had = !!localStorage.getItem(HAD_ACCOUNT); } catch { /* storage blocked */ }
    router.replace(signedOutOnPurpose ? "/" : had ? "/?login=true" : "/?signup=true");
  }, [current.hydrated, current.isLoggedIn, current.needsOnboarding, router]);
  return current;
}

/** Current state outside React (e.g. right after logging in). */
export function getCitizenState() {
  return state;
}

/** Re-reads the profile (e.g. after a property purchase changed the balance on the server). */
export function refreshCitizen() {
  return loadSession();
}

// ---------------------------------------------------------------- auth

export type AuthResult = { ok: true; needsConfirmation?: boolean } | { ok: false; error: string };

const friendly = (message: string) =>
  /already registered|already been registered/i.test(message) ? "An account with this email already exists. Log in instead."
  : /invalid login credentials/i.test(message) ? "Email or password is incorrect."
  : /email not confirmed/i.test(message) ? "Please confirm your email first — check your inbox for the link."
  : /rate limit|too many/i.test(message) ? "We're getting a lot of sign-ups right now and can't send another confirmation email yet. Please try again in a little while."
  : /email address .* is invalid/i.test(message) ? "That email address doesn't look right — please check it."
  : /password/i.test(message) && /at least/i.test(message) ? "Password must be at least 6 characters."
  : message;

export async function isUsernameTaken(username: string) {
  const { data } = await supabase().from("profiles").select("id").eq("username", username).maybeSingle();
  return !!data;
}

/**
 * Creates the account. Preferred path: the server creates it already confirmed (no email is sent),
 * then we log straight in. Without the server key, falls back to Supabase sign-up, which emails a
 * confirmation link and only gives a session once it's clicked.
 */
/** Sign-up asks only email, username and password (and a 21+ tick): the name starts as the username, and the name and
 *  date of birth are asked later in the game (AgeGate, "Complete your profile"). */
export async function signUpWithEmail(email: string, password: string, meta: { username: string; display_name?: string; dob?: string }): Promise<AuthResult> {
  const display_name = meta.display_name?.trim() || meta.username;
  const res = await fetch("/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, username: meta.username, display_name, dob: meta.dob, adult: true }),
  }).catch(() => null);
  if (res && res.status !== 501) {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: body.error ?? "Sign-up failed. Please try again." };
    return logIn(email, password);
  }
  // Instant sign-up: the account is created already confirmed, then signed in — no email step.
  const { error } = await supabase().rpc("register_account", meta.dob
    ? { p_email: email, p_password: password, p_username: meta.username, p_display_name: display_name, p_dob: meta.dob }
    : { p_email: email, p_password: password, p_username: meta.username, p_display_name: display_name });
  if (error) {
    const m = error.message;
    return {
      ok: false,
      error: /already_registered/.test(m) ? "An account with this email already exists. Log in instead."
        : /too_young/.test(m) ? "Dubai Life is for players aged 21 and over."
        : /username_taken/.test(m) ? `@${meta.username} is taken — pick another username.`
        : /invalid_email/.test(m) ? "That email address doesn't look right — please check it."
        : /weak_password/.test(m) ? "Password must be at least 8 characters."
        : /invalid_username/.test(m) ? "Usernames are 3–24 letters, numbers, dots or underscores."
        : /too_many/.test(m) ? "Lots of people are joining right now — please try again in a minute."
        : "Sign-up failed. Please try again.",
    };
  }
  return logIn(email, password);
}


export async function resendConfirmation(email: string): Promise<AuthResult> {
  const { error } = await supabase().auth.resend({ type: "signup", email, options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=/onboarding/look` } });
  return error ? { ok: false, error: friendly(error.message) } : { ok: true };
}

/** Signs in with an email address or a @username. */
export async function logIn(identifier: string, password: string): Promise<AuthResult> {
  let email = identifier.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    // A username: the server swaps it for the account email only if the password is right.
    const { data, error: lookupError } = await supabase().rpc("email_for_login", { p_username: email, p_password: password });
    if (lookupError) return { ok: false, error: /too_many/.test(lookupError.message) ? "Too many attempts. Please wait 15 minutes and try again." : "Couldn't log in. Please try again." };
    if (!data) return { ok: false, error: "Username or password is incorrect." };
    email = data as string;
  }
  const { error } = await supabase().auth.signInWithPassword({ email, password });
  if (error) return { ok: false, error: friendly(error.message) };
  await loadSession();
  return { ok: true };
}

export type OAuthProvider = "google";

/** Signs in or signs up using Google OAuth. */
export async function signInWithOAuthProvider(provider: OAuthProvider = "google", redirectTo?: string) {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const target = redirectTo ?? `${origin}/auth/callback`;
  const options: { redirectTo: string; queryParams?: Record<string, string>; scopes?: string } = {
    redirectTo: target,
  };
  if (provider === "google") {
    options.queryParams = { access_type: "offline", prompt: "select_account" };
  }
  const { data, error } = await supabase().auth.signInWithOAuth({
    provider,
    options,
  });
  return { data, error };
}

/** Signs in or signs up using Google OAuth. */
export const signInWithGoogle = (redirectTo?: string) => signInWithOAuthProvider("google", redirectTo);

/** Finishes onboarding: creates the profile row for the signed-in account. */
export async function createProfile(input: { username: string; name: string; balance: number; game: GameState }): Promise<AuthResult> {
  const userId = state.session?.userId;
  if (!userId) return { ok: false, error: "Your session expired. Please log in again." };
  let chosenUsername = input.username.replace(/^@/, "").trim().toLowerCase();
  // If the username is already taken by someone else (e.g. from an automated handle), append a random suffix
  const { data: existing } = await supabase().from("profiles").select("id").eq("username", chosenUsername).maybeSingle();
  if (existing && existing.id !== userId) {
    chosenUsername = `${chosenUsername.slice(0, 18)}_${Math.floor(1000 + Math.random() * 9000)}`;
  }
  const { error } = await supabase().from("profiles").insert({
    id: userId,
    username: chosenUsername,
    display_name: input.name,
    balance: input.balance,
    citizen: input.game,
  });
  if (error) return { ok: false, error: /duplicate key.*username/i.test(error.message) ? "That username is taken — go back and pick another." : error.message };
  await loadSession();
  return { ok: true };
}

export async function signOut() {
  signedOutOnPurpose = true;
  // The next log-in gets what's new and what to do, at home and on the map.
  try { sessionStorage.removeItem("home-actions-hidden"); sessionStorage.removeItem("map-actions-seen"); } catch { /* storage blocked */ }
  setState({ ...state, citizen: null, isLoggedIn: false, needsOnboarding: false, session: null });
  await supabase().auth.signOut();
}

// ---------------------------------------------------------------- game state

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function gameStateOf(c: Citizen): GameState {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, name, username, email, balance, createdAt, ...game } = c;
  return game;
}

/** Updates the citizen locally and saves its game state to the profile shortly after. */
export function updateCitizen(fn: (c: Citizen) => Citizen) {
  if (!state.citizen) return;
  const next = fn(state.citizen);
  edit(next);
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    // Saves the latest copy (another tab may have edited since), and tries once more if it didn't go through.
    const save = () => { const c = state.citizen; return c && c.id === next.id ? supabase().from("profiles").update({ citizen: gameStateOf(c) }).eq("id", c.id) : null; };
    void Promise.resolve(save()).then((r) => { if (r?.error) setTimeout(() => void save(), 3000); });
  }, 600);
}

/**
 * Adds (or with a negative delta, removes) AED. Returns false without changing anything if the
 * citizen can't afford it. The server confirms the change; if it refuses, the balance is re-read.
 */
export function adjustBalance(delta: number): boolean {
  const c = state.citizen;
  if (!c) return false;
  const balance = c.balance + delta;
  if (balance < 0) return false;
  setState({ ...state, citizen: { ...c, balance } });
  supabase().rpc("adjust_balance", { p_delta: delta }).then(({ data, error }) => {
    if (error) loadSession();
    else if (state.citizen) setState({ ...state, citizen: { ...state.citizen, balance: Number(data) } });
  });
  return true;
}

/** Charges the price and adds the item to storage. Returns its uid, or null if unaffordable. */
export function buyFurniture(itemId: string, price: number): string | null {
  if (!adjustBalance(-price)) return null;
  const uid = `${itemId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  updateCitizen((c) => ({ ...c, furniture: [...(c.furniture ?? []), { uid, itemId, placement: null }] }));
  return uid;
}

/** Places, moves, or (with null) stores an owned item. */
export function setFurniturePlacement(uid: string, placement: Placement | null, tier?: HousingTier) {
  updateCitizen((c) => {
    const activeTier = tier ?? getHousingTierFromText(c.home);
    return {
      ...c,
      // Includes what came with the home, so those can be moved and stored too.
      furniture: withHomeItems(c.furniture ?? [], activeTier).map((f) => (f.uid === uid ? { ...f, placement } : f)),
    };
  });
}

/** Raises (or lowers) a need, clamped to 0–100. */
export function boostNeed(need: NeedKey, amount: number) {
  updateCitizen((c) => {
    const needs = { ...DEFAULT_NEEDS, ...c.needs };
    return { ...c, needs: { ...needs, [need]: Math.max(0, Math.min(100, needs[need] + amount)) } };
  });
}

// ---------------------------------------------------------------- academics

/** Enrolls citizen in an academic course, charging tuition. Returns false if funds are insufficient. */
export function enrollInCourse(courseId: string, tuitionFee: number): boolean {
  if (tuitionFee > 0 && !adjustBalance(-tuitionFee)) {
    return false;
  }
  updateCitizen((c) => {
    const academic: CitizenAcademic = c.academic ?? { enrolled: {}, diplomas: [], degrees: [], activeBuffs: [] };
    const enrolled = { ...academic.enrolled };
    if (!enrolled[courseId]) {
      enrolled[courseId] = {
        enrolledAt: new Date().toISOString(),
        completedLessons: [],
        lastStudiedAt: new Date().toISOString(),
      };
    }
    return {
      ...c,
      academic: {
        ...academic,
        enrolled,
      },
    };
  });
  return true;
}

/** Marks a lesson number as completed for a given course. */
export function completeLesson(courseId: string, lessonNumber: number) {
  updateCitizen((c) => {
    const academic: CitizenAcademic = c.academic ?? { enrolled: {}, diplomas: [], degrees: [], activeBuffs: [] };
    const current = academic.enrolled[courseId] ?? {
      enrolledAt: new Date().toISOString(),
      completedLessons: [],
    };
    const completedSet = new Set(current.completedLessons);
    completedSet.add(lessonNumber);
    const updated = {
      ...current,
      completedLessons: Array.from(completedSet).sort((a, b) => a - b),
      lastStudiedAt: new Date().toISOString(),
    };
    return {
      ...c,
      academic: {
        ...academic,
        enrolled: {
          ...academic.enrolled,
          [courseId]: updated,
        },
      },
    };
  });
}

/** Records final exam passage, assigns degree/diploma, adds superpower buff and graduation gown item. */
export function graduateCourse(
  courseId: string,
  score: number,
  honors: "Pass" | "Cum Laude" | "Magna Cum Laude" | "Summa Cum Laude",
  buffId: string,
  isSecondary: boolean
) {
  updateCitizen((c) => {
    const academic: CitizenAcademic = c.academic ?? { enrolled: {}, diplomas: [], degrees: [], activeBuffs: [] };
    const current = academic.enrolled[courseId] ?? {
      enrolledAt: new Date().toISOString(),
      completedLessons: [],
    };
    const enrolled = {
      ...academic.enrolled,
      [courseId]: {
        ...current,
        examScore: score,
        examPassed: true,
        graduatedAt: new Date().toISOString(),
        honors,
        lastStudiedAt: new Date().toISOString(),
      },
    };

    const diplomas = new Set(academic.diplomas);
    const degrees = new Set(academic.degrees);
    if (isSecondary) diplomas.add(courseId);
    else degrees.add(courseId);

    const activeBuffs = new Set(academic.activeBuffs);
    if (buffId) activeBuffs.add(buffId);

    // Also award graduation cap and gown in inventory if not already owned!
    const inventory = [...(c.inventory ?? [])];
    const hasGown = inventory.some((item) => item.productId === "academic-gown");
    if (!hasGown) {
      inventory.push({
        uid: `gown-${Date.now().toString(36)}`,
        productId: "academic-gown",
        storeId: "academic-city",
        name: "Academic Cap & Gown",
        price: 0,
        boughtAt: new Date().toISOString(),
        icon: "🎓",
        wearable: "head" as any,
      });
    }

    return {
      ...c,
      inventory,
      academic: {
        enrolled,
        diplomas: Array.from(diplomas),
        degrees: Array.from(degrees),
        activeBuffs: Array.from(activeBuffs),
      },
    };
  });
}

/** A citizen who joined in the last two days: first-run welcomes and tours are only for them. */
export const isNewCitizen = (c: Citizen | null | undefined) =>
  !!c?.createdAt && Date.now() - Date.parse(c.createdAt) < 2 * 86_400_000;

/** True while any dialog is on screen, a popup has its turn, or the player has something open (lib/popups), so
    prompts that still check for themselves don't stack on top of each other. */
export const dialogOpen = () =>
  popupsActive() || (typeof document !== "undefined" && !!document.querySelector('[role="dialog"], [aria-modal="true"]'));
