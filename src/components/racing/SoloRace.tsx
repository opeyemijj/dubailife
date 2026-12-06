"use client";

// Racing on your own (/race-solo/<sport>): cars at the Autodrome, superbikes, horses at Meydan, camels at Al Marmoom.
// Practice alone against the clock, or race the computer: up to 7 computer racers (always shown as 🤖, never as
// players) at Easy, Normal or Hard. Nothing is sent, paid or won: it's for getting quicker before racing friends.
// Your best time on each track and distance is kept on this device.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useCitizen, useRequireCitizen } from "@/lib/citizenStore";
import { RaceScene, type BotLevel } from "@/components/autodrome/RaceScene";
import { raceAudio } from "@/lib/raceAudio";
import { lapTime, myRaceCars, sportDef, trackDef, tracksFor, DEFAULT_TRACK, type RaceCar, type Racer, type Sport } from "@/lib/autodrome";
import { carName } from "@/lib/cityFeed";
import { PAINTS } from "@/lib/cars";
import { gameAudio } from "@/utils/gameAudio";

/** Cars the Autodrome lends for practice, for anyone without one (or to try something faster). */
const TRACK_CARS = ["nissan-sunny", "toyota-camry", "bmw-5", "porsche-911-turbo-s", "lamborghini-huracan"];
const CAR_LAPS = [1, 2, 3, 5];
const BOT_NAMES = ["Saqr", "Ghazal", "Barq", "Reem", "Sahm", "Najm", "Hamdan"];
const LEVELS: Array<{ id: BotLevel; label: string; about: string }> = [
  { id: "easy", label: "Easy", about: "Gentle: they leave room to learn" },
  { id: "normal", label: "Normal", about: "A fair race" },
  { id: "hard", label: "Hard", about: "Quick, and they don't brake early" },
];
/** A race starting in 4 seconds (the lights), keyed by when it was set up. */
const lightsOut = () => { const now = Date.now(); return { startsAt: now + 4000, key: now }; };
const bestKey = (sport: Sport, track: string, laps: number) => `dl-solo-best:${sport}:${track}:${laps}`;
const readBest = (k: string) => { try { const v = Number(localStorage.getItem(k)); return v > 0 ? v : null; } catch { return null; } };

const DEMO = { id: "me", username: "you", look: undefined };

/** Signed in (or, in the development preview, a stand-in). */
function useRacer(demo: boolean) {
  const signedIn = useCitizen().citizen;
  return demo ? DEMO : signedIn;
}
function RequireSignIn() { useRequireCitizen(); return null; }

export function SoloRace({ sport, demo = false }: { sport: Sport;
  /** Development only (/dev/solo-race): no sign-in. */
  demo?: boolean }) {
  const citizen = useRacer(demo);
  const def = sportDef(sport);
  const tracks = tracksFor(sport);
  const home = sport === "car" ? "/autodrome" : `/racing/${sport}`;
  const [mode, setMode] = useState<"practice" | "cpu">("cpu");
  const [level, setLevel] = useState<BotLevel>("normal");
  const [rivals, setRivals] = useState(3);
  const [track, setTrack] = useState(sport === "car" || sport === "bike" ? DEFAULT_TRACK : tracks[0]?.id ?? DEFAULT_TRACK);
  const lapsList = def ? def.laps : CAR_LAPS;
  const [laps, setLaps] = useState(lapsList[0]);
  const [mount, setMount] = useState(def?.mounts[0]?.id ?? "");
  const [cars, setCars] = useState<RaceCar[]>([]);
  const [car, setCar] = useState<string>(`lend:${TRACK_CARS[0]}`);
  const [race, setRace] = useState<{ racers: Racer[]; startsAt: number; key: number } | null>(null);
  const [result, setResult] = useState<{ ms: number; place?: number; best: number | null; newBest: boolean } | null>(null);
  const [best, setBest] = useState<number | null>(null);
  const maxRivals = sport === "horse" || sport === "camel" ? 7 : 5;

  useEffect(() => {
    if (sport !== "car" || demo) return;
    let live = true;
    void myRaceCars().then((r) => { if (!live) return; const mine = r.data ?? []; setCars(mine); setCar(mine[0] ? `own:${mine[0].id}` : `lend:${TRACK_CARS[0]}`); });
    return () => { live = false; };
  }, [sport, demo]);
  useEffect(() => { const t = setTimeout(() => setBest(readBest(bestKey(sport, track, laps))), 0); return () => clearTimeout(t); }, [sport, track, laps, result]);

  const ride = useMemo(() => {
    if (sport !== "car") return { car: "", mount, color: null, tune: null };
    if (car.startsWith("own:")) { const c = cars.find((x) => `own:${x.id}` === car); if (c) return { car: c.car, mount: null, color: c.color ?? null, tune: c.tune ?? null }; }
    return { car: car.startsWith("lend:") ? car.slice(5) : TRACK_CARS[0], mount: null, color: null, tune: null };
  }, [sport, mount, car, cars]);

  const go = () => {
    if (!citizen) return;
    raceAudio();
    gameAudio.playConfirmSound();
    const me: Racer = { id: citizen.id, username: citizen.username, look: citizen.look ?? null, car: ride.car, mount: ride.mount, color: ride.color, tune: ride.tune, plate: null, finishMs: null, place: null };
    const others: Racer[] = mode === "practice" ? [] : Array.from({ length: rivals }, (_, i) => ({
      id: `cpu-${i}`, username: `🤖${BOT_NAMES[i % BOT_NAMES.length]}`, look: null, plate: null, finishMs: null, place: null,
      // The same car as yours in a different paint (so it's the driving that differs); horses, camels and bikes from the stable.
      car: ride.car, color: sport === "car" ? PAINTS[(i * 3 + 1) % PAINTS.length]?.hex ?? null : null,
      mount: def ? def.mounts[(i + 1) % def.mounts.length].id : null,
    }));
    setResult(null);
    setRace({ racers: [me, ...others], ...lightsOut() });
  };
  const finish = (ms: number, place?: number) => {
    const k = bestKey(sport, track, laps), old = readBest(k), newBest = !old || ms < old;
    if (newBest) { try { localStorage.setItem(k, String(ms)); } catch { /* storage blocked */ } }
    setTimeout(() => {
      setResult({ ms, place: mode === "cpu" ? place : undefined, best: newBest ? ms : old, newBest });
      if (mode === "practice" ? newBest : place === 1) gameAudio.sfx("win");
    }, 1800);
  };

  if (race && citizen) {
    const n = race.racers.length;
    return (
      <>
        <RaceScene key={race.key} code="SOLO" me={citizen.id} racers={race.racers} laps={laps} track={track} sport={sport} startsAt={race.startsAt}
          bots={mode === "cpu" ? level : undefined} offline onFinish={finish} onLeave={() => { setRace(null); setResult(null); }} />
        {result && (
          <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-[2rem] bg-slate-950 border border-white/10 text-white p-5 space-y-3 text-center">
              <p className="text-5xl">{result.place === 1 ? "🏆" : result.place === 2 ? "🥈" : result.place === 3 ? "🥉" : "🏁"}</p>
              <h2 className="text-2xl font-black">{result.place ? (result.place === 1 ? "You won!" : `You finished P${result.place} of ${n}`) : "Practice done"}</h2>
              <p className="font-mono text-xl">{lapTime(result.ms)}</p>
              <p className={`text-sm font-black ${result.newBest ? "text-amber-300" : "text-white/60"}`}>{result.newBest ? "⭐ New personal best!" : `Your best here: ${lapTime(result.best ?? result.ms)}`}</p>
              <button onClick={go} className="w-full h-12 rounded-2xl bg-white text-slate-950 font-black">Race again ▶</button>
              <button onClick={() => { setRace(null); setResult(null); }} className="w-full h-11 rounded-2xl bg-white/10 font-black text-sm">Change the race</button>
              <Link href={home} className="block text-xs font-bold text-white/60">Race friends instead</Link>
            </div>
          </div>
        )}
      </>
    );
  }

  const chip = (on: boolean) => `rounded-xl font-black text-xs ${on ? "bg-white text-slate-950" : "bg-black/25 text-white"}`;
  return (
    <main className={`min-h-[100dvh] bg-gradient-to-b ${def?.gradient ?? "from-red-700 to-slate-950"} text-white pb-16`}>
      {!demo && <RequireSignIn />}
      <div className="mx-auto max-w-md p-4 pt-[max(1rem,env(safe-area-inset-top))] space-y-4">
        <div className="flex items-center gap-3">
          <Link href={home} aria-label="Back" className="w-10 h-10 rounded-full bg-black/25 flex items-center justify-center"><ArrowLeft className="w-4 h-4" /></Link>
          <div>
            <h1 className="text-xl font-black">{def?.icon ?? "🏎️"} Race on your own</h1>
            <p className="text-xs text-white/70">{def ? `${def.name} · ${def.venue}` : "Cars · Dubai Autodrome"} · free, nothing to win or lose</p>
          </div>
        </div>

        <section className="rounded-3xl bg-black/25 p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setMode("practice")} className={`h-16 ${chip(mode === "practice")}`}><span className="block text-lg">⏱️</span>Practice alone</button>
            <button onClick={() => setMode("cpu")} className={`h-16 ${chip(mode === "cpu")}`}><span className="block text-lg">🤖</span>Race the computer</button>
          </div>
          {mode === "cpu" && (
            <>
              <div className="grid grid-cols-3 gap-2">{LEVELS.map((l) => <button key={l.id} onClick={() => setLevel(l.id)} className={`h-10 ${chip(level === l.id)}`}>{l.label}</button>)}</div>
              <p className="text-[11px] text-white/60 text-center">{LEVELS.find((l) => l.id === level)!.about}</p>
              <div className="flex items-center gap-2">
                <span className="text-xs font-black flex-1">Computer racers</span>
                {Array.from({ length: maxRivals }, (_, i) => i + 1).map((n) => <button key={n} onClick={() => setRivals(n)} className={`w-8 h-8 ${chip(rivals === n)}`}>{n}</button>)}
              </div>
            </>
          )}
        </section>

        <section className="rounded-3xl bg-black/25 p-3 space-y-2">
          <p className="text-sm font-black">{sport === "car" ? "Your car" : def?.pick ?? "Your ride"}</p>
          {sport === "car" ? (
            <div className="grid grid-cols-2 gap-2">
              {cars.map((c) => <button key={c.id} onClick={() => setCar(`own:${c.id}`)} className={`h-12 px-2 ${chip(car === `own:${c.id}`)}`}>{carName(c.car)}<span className="block text-[10px] opacity-60">yours</span></button>)}
              {TRACK_CARS.map((id) => <button key={id} onClick={() => setCar(`lend:${id}`)} className={`h-12 px-2 ${chip(car === `lend:${id}`)}`}>{carName(id)}<span className="block text-[10px] opacity-60">track car</span></button>)}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {def?.mounts.map((m) => <button key={m.id} onClick={() => setMount(m.id)} className={`h-12 px-2 ${chip(mount === m.id)}`}>{m.name}<span className="block text-[10px] opacity-60">{m.breed}</span></button>)}
            </div>
          )}
        </section>

        <section className="rounded-3xl bg-black/25 p-3 space-y-2">
          <p className="text-sm font-black">Track</p>
          <div className="grid grid-cols-2 gap-2">
            {tracks.map((t) => <button key={t.id} onClick={() => setTrack(t.id)} className={`h-12 px-2 ${chip(track === t.id)}`}>{t.name}</button>)}
          </div>
          <p className="text-[11px] text-white/60">{trackDef(track).blurb}</p>
          <div className="flex items-center gap-2">
            <span className="text-xs font-black flex-1">Laps</span>
            {lapsList.map((n) => <button key={n} onClick={() => setLaps(n)} className={`w-10 h-9 ${chip(laps === n)}`}>{n}</button>)}
          </div>
          <p className="text-xs text-white/70">🏅 Your best: <b>{best ? lapTime(best) : "no time yet"}</b></p>
        </section>

        <button onClick={go} disabled={!citizen || (sport !== "car" && !mount)} className="w-full h-14 rounded-2xl bg-white text-slate-950 text-lg font-black shadow-xl disabled:opacity-50">
          {mode === "practice" ? "Start practice ▶" : `Race ${rivals} computer ${rivals === 1 ? "racer" : "racers"} ▶`}
        </button>
      </div>
    </main>
  );
}
