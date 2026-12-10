"use client";

import { FIRST_JOBS, guestPay, guestShift } from "@/lib/firstDay";
import { isInviteCode, pendingInvite, rememberInvite } from "@/lib/invites";
import { requestPasswordReset } from "@/lib/email";
import { InstallApp } from "@/components/pwa/InstallApp";
import { compact, useSiteStats } from "@/lib/siteStats";
import { PLACES } from "@/lib/city/places";
import React, { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { SITE } from "@/lib/site";
import { 
  Users, Eye, EyeOff, X, Calendar as CalendarIcon, 
  Check, ShieldCheck, ChevronDown
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useOnlineCount, formatOnline } from "@/lib/presence";
import { getCitizenState, isUsernameTaken, logIn, signInWithOAuthProvider, type OAuthProvider, signUpWithEmail, type Citizen } from "@/lib/citizenStore";
import { useSignupDraft, updateSignupDraft, type SignupForm } from "@/lib/signupDraft";

interface LandingOverlayProps {
  isLoggedIn?: boolean;
  citizen?: Citizen | null;
  onLogout?: () => void;
}

/** Social accounts shown under the sign-up / log-in buttons. Add each account's link as `href` when ready. */
const SOCIALS: Array<{ label: string; href?: string }> = SITE.socials;

export function LandingOverlay({
  isLoggedIn = false,
  citizen,
  onLogout,
}: LandingOverlayProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // An invite (?ref=username) and optional deep-link destination (?go=/place/...) are remembered until signed in.
  const ref = searchParams.get("ref");
  const go = searchParams.get("go");
  const invite = searchParams.get("invite");
  const via = searchParams.get("via");
  useEffect(() => {
    // A party or Space link (?via=host:kind:ref): counted for the host once they're signed in (LifeHub).
    if (via && /^[a-z0-9_]{3,24}:(party|space):[\w-]{1,80}$/.test(via)) { try { localStorage.setItem("dl_via", via); } catch { /* storage blocked */ } }
  }, [via]);
  useEffect(() => {
    if (isInviteCode(invite)) rememberInvite(invite);
    if (ref && /^[a-z0-9_]{3,24}$/.test(ref)) { try { localStorage.setItem("dl_ref", ref); } catch { /* storage blocked */ } }
    if (go && go.startsWith("/") && !go.startsWith("//")) { try { localStorage.setItem("dl_go", go); } catch { /* storage blocked */ } }
  }, [ref, go, invite]);
  const onlineCount = useOnlineCount();
  const { visits } = useSiteStats();
  const placeCount = PLACES.reduce((n, p) => n + p.venues.filter((v) => !v.comingSoon).length, 0);
  const draft = useSignupDraft();

  // Modals follow the URL so a refresh keeps the user where they were:
  // /?signup=true (form) · /?login=true (log in)
  const authTab: "signup" | "login" | null =
    searchParams.get("login") === "true" ? "login"
    : searchParams.get("signup") === "true" || searchParams.get("auth") === "true" ? "signup"
    : null;
  const authModalOpen = authTab !== null;
  const setAuthTab = (tab: "signup" | "login") => router.replace(tab === "login" ? "/?login=true" : "/?signup=true", { scroll: false });
  const closeAuth = () => router.replace("/", { scroll: false });

  // Sign-up form fields live in the draft (not the password).
  const form = draft?.form ?? {};
  const setField = <K extends keyof SignupForm>(key: K) => (value: SignupForm[K]) =>
    updateSignupDraft((d) => ({ form: { ...d.form, [key]: value } }));
  const name = form.name ?? "";
  const username = form.username ?? "";
  const setUsername = setField("username");
  const email = form.email ?? "";
  const setEmail = setField("email");
  const agree18 = form.agree18 ?? false;
  const setAgree18 = setField("agree18");
  const [password, setPassword] = useState("");
  // Worked a first shift before signing up (/first-job): its pay waits for their account.
  const [hiredAt, setHiredAt] = useState<string | null>(null);
  const [guestAed, setGuestAed] = useState(0);
  useEffect(() => {
    const s = guestShift();
    const t = setTimeout(() => { setHiredAt(s ? FIRST_JOBS.find((j) => j.id === s.job)?.name ?? null : null); setGuestAed(s ? guestPay(s) : 0); }, 0);
    return () => clearTimeout(t);
  }, [authTab]);
  const [showPassword, setShowPassword] = useState(false);

  // /?signup=true&confirm=email — account created, waiting for the confirmation link.
  const awaitingEmail = authTab === "signup" && searchParams.get("confirm") === "email";
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moreLinks, setMoreLinks] = useState(false);

  // Login form state
  const [loginIdentifier, setLoginIdentifier] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  const handleOpenSignUp = () => router.push("/?signup=true", { scroll: false });
  const handleOpenLogIn = () => router.push("/?login=true", { scroll: false });

  // Forgot password (/?login=true&forgot=1): emails a reset link; never says whether the account exists.
  const forgot = searchParams.get("forgot") === "1";
  const [resetSent, setResetSent] = useState<string | null>(null);
  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginIdentifier.trim()) return;
    setBusy(true); setAuthError(null);
    const err = await requestPasswordReset(loginIdentifier.trim());
    setBusy(false);
    if (err) setAuthError(err);
    else setResetSent(loginIdentifier.trim());
  };

  const handleOAuthSignIn = async (provider: OAuthProvider = "google") => {
    setBusy(true);
    setAuthError(null);
    try {
      const { error } = await signInWithOAuthProvider(provider);
      if (error) {
        setAuthError(error.message);
        setBusy(false);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not sign in with Google. Please try again.";
      setAuthError(message);
      setBusy(false);
    }
  };

  const cleanUsername = (username.trim().replace(/^@/, "") || name.trim().replace(/\s+/g, "_")).toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 24);

  // Sign-up asks only what's needed to play (the retention review, 2026-12-08): email, username, password and
  // that they're 21+. Their name and date of birth are asked later, in the game ("Complete your profile").
  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!agree18) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setAuthError("Enter a valid email — you'll use it to log in.");
    if (cleanUsername.length < 3) return setAuthError("Username needs at least 3 letters, numbers or underscores.");
    if (password.length < 8) return setAuthError("Password must be at least 8 characters.");
    setBusy(true);
    try {
      if (await isUsernameTaken(cleanUsername)) return setAuthError(`@${cleanUsername} is taken — pick another username.`);
      const result = await signUpWithEmail(email.trim(), password, { username: cleanUsername });
      if (!result.ok) return setAuthError(result.error);
      // Only a sign-up the server accepted becomes the account onboarding uses.
      updateSignupDraft({ account: { name: cleanUsername, username: cleanUsername, email: email.trim() } });
      setPassword("");
      if (result.needsConfirmation) router.replace("/?signup=true&confirm=email", { scroll: false });
      else router.push("/onboarding/look");
    } finally {
      setBusy(false);
    }
  };

  // Signed out after making the account here: its email, ready to log in with.
  const accountEmail = draft?.account?.email ?? "";
  useEffect(() => {
    if (!awaitingEmail || !accountEmail) return;
    const t = setTimeout(() => setLoginIdentifier((v) => v || accountEmail), 0);
    return () => clearTimeout(t);
  }, [awaitingEmail, accountEmail]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBusy(true);
    const result = await logIn(loginIdentifier.trim(), loginPassword);
    setBusy(false);
    if (!result.ok) return setAuthError(result.error);
    setLoginPassword("");
    // Came from an invite: back to it (it shows what's left to do).
    const pending = pendingInvite();
    router.push(getCitizenState().needsOnboarding ? "/onboarding/look" : pending ? `/i/${pending}` : "/home");
  };


  return (
    <>
      {/* 1. TOP FLOATING BAR (As shown in Screenshot 1) */}
      <header className="absolute top-3 sm:top-5 left-0 w-full z-40 pointer-events-none px-3 sm:px-6">
        <div className="max-w-6xl mx-auto flex flex-col items-center gap-2">
          
          {/* Main Top Header Pill */}
          <div className="w-full flex items-center justify-between gap-2 pointer-events-auto">
            {/* Left Brand & Online Stats Pill */}
            <div className="flex items-center gap-2.5 sm:gap-3 bg-white/95 hover:bg-white backdrop-blur-xl border border-white shadow-[0_8px_30px_rgb(0,0,0,0.12)] px-3 sm:px-4 py-2 rounded-full transition-all">
              <Link href="/explore" className="flex items-center gap-1.5 font-black text-slate-900 text-xs sm:text-sm">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/icon-192.png" alt="" width={22} height={22} className="w-[22px] h-[22px] rounded-md" />
                <span>Dubai Life</span>
              </Link>

              <div className="w-[1px] h-3.5 bg-slate-200" />

              <div className="flex items-center gap-1.5 text-xs sm:text-xs font-bold text-emerald-600">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>{formatOnline(onlineCount)} online</span>
              </div>

              <div className="hidden xs:flex sm:flex items-center gap-1 text-xs sm:text-xs font-bold text-slate-500">
                <Eye className="w-3.5 h-3.5 text-slate-400" />
                <span>{compact(visits)} visits</span>
              </div>
            </div>

            {/* Quick Stats Pills (Hidden on small mobile) */}
            <div className="hidden md:flex items-center gap-2">
              <div className="flex items-center gap-1 bg-white/90 backdrop-blur-md px-3 py-1.5 rounded-full text-xs font-bold text-slate-700 shadow-sm border border-slate-100">
                <span>🏛️</span>
                <span>{placeCount} places to visit</span>
              </div>
            </div>

            {/* Signed in: a way home and out. Signed out, Sign up and Log in are in the card at the bottom. */}
            {isLoggedIn && (
              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  onClick={() => router.push("/home")}
                  className="px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-full bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white font-black text-xs sm:text-sm transition-all shadow-md shadow-emerald-500/20 flex items-center gap-1.5"
                >
                  <span>🏠 My Home</span>
                </button>
                <button
                  onClick={onLogout}
                  className="px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-full bg-white hover:bg-slate-50 active:scale-95 text-slate-700 border border-slate-200/80 font-bold text-xs sm:text-sm transition-all shadow-sm"
                >
                  Log out
                </button>
              </div>
            )}
          </div>

          {/* Governor Ticker Banner (As shown in Screenshot 1) */}
          <div className="hidden sm:inline-flex items-center gap-2 bg-emerald-800/90 hover:bg-emerald-800 backdrop-blur-md text-white text-xs font-bold px-4 py-1.5 rounded-full shadow-lg border border-emerald-600/50 pointer-events-auto transition-transform">
            <span>🏛️</span>
            <span>Welcome to Dubai Life! Claim your apartment in Downtown and meet people in the city 🌴</span>
          </div>

        </div>
      </header>

      {/* 2. BOTTOM FLOATING CARD (As shown in Screenshot 1) */}
      <div className="absolute bottom-[max(1rem,calc(env(safe-area-inset-bottom)+0.5rem))] sm:bottom-8 left-0 w-full z-40 pointer-events-none px-4">
        <div className="max-w-md mx-auto bg-white/95 backdrop-blur-2xl border border-white shadow-[0_20px_60px_-15px_rgba(0,0,0,0.3)] rounded-3xl p-4 sm:p-5 pointer-events-auto text-center space-y-3.5">
          
          {/* Players online now */}
          <div className="flex items-center justify-center gap-2 text-xs sm:text-sm font-bold text-slate-800">
            {/* 4 Overlapping Avatar Circles */}
            <div className="flex items-center -space-x-2">
              <div className="w-6 h-6 rounded-full border-2 border-white bg-amber-400 flex items-center justify-center text-xs">🧔🏾</div>
              <div className="w-6 h-6 rounded-full border-2 border-white bg-pink-400 flex items-center justify-center text-xs">👩🏻</div>
              <div className="w-6 h-6 rounded-full border-2 border-white bg-blue-400 flex items-center justify-center text-xs">👨🏽</div>
              <div className="w-6 h-6 rounded-full border-2 border-white bg-emerald-400 flex items-center justify-center text-xs">🧕🏼</div>
            </div>
            <span>
              <strong className="font-black text-slate-900">{formatOnline(onlineCount)} players</strong> online now · free to play
            </span>
          </div>

          {/* Action Buttons */}
          {isLoggedIn ? (
            <div className="flex flex-row gap-2">
              <button
                onClick={() => router.push("/home")}
                className="flex-1 py-3 px-6 rounded-2xl bg-emerald-700 hover:bg-emerald-800 active:scale-98 text-white font-black text-sm sm:text-base shadow-lg shadow-emerald-500/25 transition-all flex items-center justify-center gap-2"
              >
                <span>🏠 My Apartment</span>
              </button>
              <button
                onClick={() => router.push("/explore")}
                className="flex-1 py-3 px-6 rounded-2xl bg-slate-900 hover:bg-slate-800 active:scale-98 text-white font-bold text-sm sm:text-base transition-all flex items-center justify-center gap-2"
              >
                <span>🗺️ Explore Map</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {/* The way in (owner, 2026-12-11): a quick first job, no account needed (a taxi, the metro or a walk to
                  Karak House, KFC or McDonald's, then the shift), and the sign-up after it to collect the pay. Other
                  jobs ask for the account first. (2026-12-09 to 12-10 it was the sign-up first.) */}
              <button
                onClick={() => router.push("/first-job")}
                className="w-full py-3.5 px-6 rounded-2xl bg-emerald-700 hover:bg-emerald-800 active:scale-98 text-white font-black text-base shadow-lg shadow-emerald-500/25 transition-all"
              >
                Get started · free
              </button>
              {/* Already playing: log in, or Google, side by side */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={handleOpenLogIn}
                  className="py-2.5 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 font-bold text-sm active:scale-[0.98] transition-all"
                >
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => handleOAuthSignIn("google")}
                  aria-label="Continue with Google"
                  className="py-2.5 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 font-bold text-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden>
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                  </svg>
                  <span>Google</span>
                </button>
              </div>
              {/* Straight to the account, for anyone who'd rather (nothing from before is lost). */}
              <button onClick={handleOpenSignUp} className="w-full text-xs font-bold text-slate-500 hover:text-slate-700">Create a free account first</button>
            </div>
          )}

          {/* Everything else, small and out of the way: how to play, the app, and the site's links behind "More". */}
          <div className="flex items-center justify-center gap-4 text-xs font-bold text-slate-500">
            <Link href="/wiki" className="hover:text-slate-800">How to play</Link>
            <InstallApp />
            <button type="button" onClick={() => setMoreLinks((m) => !m)} aria-expanded={moreLinks} className="hover:text-slate-800">More {moreLinks ? "▴" : "▾"}</button>
          </div>
          {moreLinks && (
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] font-bold text-slate-400">
              <Link href="/about" className="hover:text-slate-700">About</Link>
              <Link href="/privacy" className="hover:text-slate-700">Privacy</Link>
              <Link href="/terms" className="hover:text-slate-700">Terms</Link>
              <Link href="/cookies" className="hover:text-slate-700">Cookies</Link>
              <Link href="/investors" className="hover:text-slate-700">Investors</Link>
              <Link href="/legal" className="hover:text-slate-700">Legal</Link>
              {SOCIALS.map((n) => n.href
                ? <a key={n.label} href={n.href} target="_blank" rel="noopener noreferrer" className="hover:text-slate-700">{n.label}</a>
                : <span key={n.label}>{n.label}</span>)}
            </div>
          )}

        </div>
      </div>

      {/* 3. SIGN UP & LOG IN MODAL (Screenshot 2) */}
      <Dialog 
        open={authModalOpen}
        onOpenChange={(open) => {
          if (!open) closeAuth();
        }}
      >
        <DialogContent className="bg-white text-slate-900 border-none shadow-2xl w-[94vw] max-w-md max-h-[90dvh] overflow-y-auto z-50 rounded-3xl p-5 sm:p-7">
          
          {/* Friendly Map-locked banner */}
          <div className="flex items-center gap-2.5 bg-emerald-50/90 border border-emerald-200/90 rounded-2xl p-3 mb-4 text-xs font-bold text-emerald-900">
            <span className="text-lg">{hiredAt ? "🪪" : "🏙️"}</span>
            <span>{hiredAt
              ? guestAed > 0
                ? `You got the job at ${hiredAt}! Your first pay (AED ${guestAed.toLocaleString()}) is waiting: create your free account or log in to collect it.`
                : `You got the job at ${hiredAt}! Create your free account to move in.`
              : "Create your free account: move into your first home and start your first job in Dubai."}</span>
          </div>
          
          {/* Segmented Tab Pill: Create account | Log in */}
          <div className="grid grid-cols-2 bg-slate-100 p-1 rounded-full mb-6 text-xs sm:text-sm font-bold">
            <button
              onClick={() => setAuthTab("signup")}
              className={`py-2 rounded-full transition-all ${
                authTab === "signup"
                  ? "bg-white text-slate-950 shadow-sm font-black"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              Create account
            </button>
            <button
              onClick={() => setAuthTab("login")}
              className={`py-2 rounded-full transition-all ${
                authTab === "login"
                  ? "bg-white text-slate-950 shadow-sm font-black"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              Log in
            </button>
          </div>

          {/* One-Tap Sign In / Sign Up with Google */}
          {!awaitingEmail && !forgot && (
            <div className="space-y-2 mb-5">
              {/* Google Sign-In */}
              <button
                type="button"
                onClick={() => handleOAuthSignIn("google")}
                disabled={busy}
                className="w-full h-11 px-4 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200/90 hover:border-slate-300 text-slate-800 font-bold text-xs sm:text-sm shadow-sm transition-all active:scale-[0.98] cursor-pointer flex items-center justify-center gap-2.5 disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>{authTab === "signup" ? "Sign up with Google" : "Sign in with Google"}</span>
              </button>


              <div className="flex items-center gap-3 pt-2">
                <div className="flex-1 h-[1px] bg-slate-200" />
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">or with email</span>
                <div className="flex-1 h-[1px] bg-slate-200" />
              </div>
            </div>
          )}

          {authTab === "signup" && awaitingEmail ? (
            /* Account made on this device, but signed out (another browser, an app's built-in browser, cleared
               cookies…). Sign-up sends no email any more (accounts are confirmed at once), so this is a log-in to
               carry on, not "check your inbox" (owner, 2026-12-11: players were waiting for an email that never came). */
            <form onSubmit={handleLoginSubmit} className="space-y-3 text-left">
              <div className="text-center space-y-1">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-3xl">🔑</div>
                <h3 className="text-lg font-black text-slate-900">Your account is ready</h3>
                <p className="text-sm text-slate-600">Log in to carry on to your avatar. Your choices so far are saved.</p>
              </div>
              <input value={loginIdentifier} onChange={(e) => setLoginIdentifier(e.target.value)} placeholder="Email or @username" autoComplete="username" aria-label="Email or username"
                className="w-full h-12 rounded-2xl bg-slate-50 border border-slate-200 px-4 font-bold text-slate-900 outline-none focus:border-emerald-500" />
              <input type="password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} placeholder="Password" autoComplete="current-password" aria-label="Password" autoFocus
                className="w-full h-12 rounded-2xl bg-slate-50 border border-slate-200 px-4 font-bold text-slate-900 outline-none focus:border-emerald-500" />
              {authError && <p role="alert" className="text-xs font-bold text-rose-600">{authError}</p>}
              <button type="submit" disabled={busy || !loginIdentifier.trim() || !loginPassword} className="w-full py-3 rounded-2xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-black text-sm">
                {busy ? "Logging in…" : "Log in and carry on"}
              </button>
              <div className="flex justify-between text-xs font-bold">
                <button type="button" onClick={() => router.push("/?login=true&forgot=1", { scroll: false })} className="text-slate-500 hover:text-slate-800">Forgot password?</button>
                <button type="button" onClick={() => { updateSignupDraft({ account: undefined }); router.replace("/?signup=true", { scroll: false }); }} className="text-slate-500 hover:text-slate-800">Not you? Start again</button>
              </div>
            </form>
          ) : authTab === "signup" ? (
            /* CREATE ACCOUNT FORM */
            <form onSubmit={handleSignUpSubmit} className="space-y-4 text-left">
              {/* Email: how they log in, and how we reach them */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">Email</label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-11 px-4 bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-emerald-500 rounded-2xl text-sm font-bold text-slate-900 outline-none transition-all"
                />
                <p className="text-xs text-slate-400 mt-1">You&apos;ll log in with it. Your name and the rest come later, in the game.</p>
              </div>

              {/* Username */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">Username</label>
                <input
                  type="text"
                  required
                  autoComplete="nickname" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  placeholder="@rashid_dxb"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.startsWith("@") ? e.target.value : "@" + e.target.value)}
                  className="w-full h-11 px-4 bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-emerald-500 rounded-2xl text-sm font-bold text-slate-900 outline-none transition-all font-mono"
                />
                <p className="text-xs text-slate-400 mt-1">Your name in the game: other players find you by it.</p>
              </div>

              {/* Password */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    minLength={6}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full h-11 pl-4 pr-11 bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-emerald-500 rounded-2xl text-sm font-bold text-slate-900 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-xs text-slate-400 mt-1">At least 8 characters. Not 123456 😅</p>
              </div>

              {/* 21+ Checkbox */}
              <div className="pt-2">
                <label className="flex items-start gap-2.5 cursor-pointer bg-slate-50 p-3 rounded-2xl border border-slate-100">
                  <input
                    type="checkbox"
                    checked={agree18}
                    onChange={(e) => setAgree18(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <span className="text-xs text-slate-600 leading-snug">
                    I&apos;m <strong>21 or over</strong> and I agree to the <span className="text-blue-600 underline">Terms</span>, <span className="text-blue-600 underline">Privacy Policy</span> and <span className="text-blue-600 underline">Disclaimer</span>.
                  </span>
                </label>
              </div>

              {/* Submit Button */}
              {authError && <p role="alert" className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{authError}</p>}
              <button
                type="submit"
                disabled={!agree18 || busy}
                className="w-full py-3.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-black text-sm sm:text-base rounded-2xl shadow-lg shadow-emerald-500/25 transition-all mt-2 active:scale-98"
              >
                Create my account · it&apos;s free
              </button>

              <p className="text-xs text-center text-slate-400 pt-1">
                Your Citizen will live in the same Dubai as everyone else who signs up.
              </p>
            </form>
          ) : (
            forgot ? (
            /* FORGOT PASSWORD */
            <form onSubmit={handleForgotSubmit} className="space-y-4 text-left">
              <div>
                <h3 className="text-base font-black text-slate-900">Forgot your password?</h3>
                <p className="text-xs text-slate-500 mt-0.5">Enter your email or @username and we&apos;ll email you a link to choose a new one.</p>
              </div>
              {resetSent ? (
                <p className="text-sm font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-2xl p-3">
                  📧 If an account matches <b>{resetSent}</b>, a reset link is on its way. It works for 1 hour. Check your spam folder too.
                </p>
              ) : (
                <input
                  type="text" required autoCapitalize="none" autoCorrect="off" autoComplete="username"
                  placeholder="you@email.com or @username" value={loginIdentifier} onChange={(e) => setLoginIdentifier(e.target.value)}
                  className="w-full h-11 px-4 bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-emerald-500 rounded-2xl text-sm font-bold text-slate-900 outline-none transition-all"
                />
              )}
              {authError && <p role="alert" className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{authError}</p>}
              {!resetSent && (
                <button type="submit" disabled={busy} className="w-full py-3.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-black text-sm sm:text-base rounded-2xl shadow-lg transition-all">
                  {busy ? "Sending…" : "Email me a reset link"}
                </button>
              )}
              <button type="button" onClick={() => { setResetSent(null); setAuthError(null); router.replace("/?login=true", { scroll: false }); }} className="w-full text-sm font-bold text-slate-500">← Back to log in</button>
            </form>
            ) : (
            /* LOG IN FORM */
            <form onSubmit={handleLoginSubmit} className="space-y-4 text-left">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">Email or @username</label>
                <input
                  type="text"
                  required
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="username"
                  placeholder="you@email.com or @username"
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  className="w-full h-11 px-4 bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-emerald-500 rounded-2xl text-sm font-bold text-slate-900 outline-none transition-all"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">Password</label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full h-11 px-4 bg-slate-100/80 focus:bg-white border border-slate-200 focus:border-emerald-500 rounded-2xl text-sm font-bold text-slate-900 outline-none transition-all"
                />
                <button type="button" onClick={() => { setAuthError(null); setResetSent(null); router.replace("/?login=true&forgot=1", { scroll: false }); }} className="mt-1.5 text-xs font-bold text-emerald-700 hover:underline">Forgot password?</button>
              </div>

              {authError && <p role="alert" className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{authError}</p>}
              <button
                type="submit"
                disabled={busy}
                className="w-full py-3.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-black text-sm sm:text-base rounded-2xl shadow-lg shadow-emerald-500/25 transition-all mt-4 active:scale-98"
              >
                {busy ? "Logging in…" : "Log in"}
              </button>
            </form>
            )
          )}

        </DialogContent>
      </Dialog>

    </>
  );
}
