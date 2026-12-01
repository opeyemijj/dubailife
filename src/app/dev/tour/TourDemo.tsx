"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { TOUR_LIST, Walkthrough } from "@/components/guide/Walkthrough";
import { DemoPhone } from "@/components/layout/PhoneOverlay";
import { SideBar, SideButton, ViewCycle } from "@/components/layout/SideBar";
import { RailButton } from "@/components/layout/mapRail";
import type { CityId } from "@/lib/city/cities";

const InteractiveMap = dynamic(() => import("@/components/map/InteractiveMap").then((m) => m.InteractiveMap), { ssr: false });

export function TourDemo() {
  const t = useSearchParams().get("t") ?? "dubai";
  const tour = TOUR_LIST.find((x) => x.id === t) ?? TOUR_LIST[0];
  const [phone, setPhone] = useState(false);
  const [run, setRun] = useState(false);
  useEffect(() => {
    const o = () => setPhone(true), c = () => setPhone(false);
    window.addEventListener("dubai:open-phone", o); window.addEventListener("dubai:close-phone", c);
    const s = setTimeout(() => setRun(true), 2500);
    return () => { window.removeEventListener("dubai:open-phone", o); window.removeEventListener("dubai:close-phone", c); clearTimeout(s); };
  }, []);
  const home = tour.id === "home";
  return (
    <main className={`fixed inset-0 ${home ? "bg-gradient-to-b from-amber-100 to-orange-200" : "bg-[#d6bc8a]"}`}>
      {!home && <InteractiveMap hideTopHUD interactionDisabled city={tour.id as CityId} />}
      <div className="fixed top-3 inset-x-3 z-40 h-12 rounded-full bg-white/95 shadow flex items-center gap-2 px-2">
        <button aria-label="Me: profile, wallet, store, goals and more" className="w-9 h-9 rounded-full bg-slate-200">🙂</button>
        <span className="flex-1" />
        <a aria-label="Wallet: AED 50,000" className="px-3 h-8 rounded-full bg-amber-100 font-black text-sm flex items-center">AED 50,000</a>
      </div>
      {!home && <RailButton n={0} icon="🔍" label="Search places" onClick={() => {}} />}
      {tour.id === "abu-dhabi" && <RailButton n={1} icon="🛂" label="Abu Dhabi Passport" onClick={() => {}} />}
      {home && (
        <>
          <SideBar>
            <SideButton icon="☰" label="Menu" tone="dark" onClick={() => {}} />
            <ViewCycle view="above" onChange={() => {}} />
            <SideButton icon="🛍️" label="Buy furniture" onClick={() => {}} />
            <SideButton icon="👕" label="Wardrobe" onClick={() => {}} />
            <SideButton icon="↔️" label="Decorate: move things" onClick={() => {}} />
          </SideBar>
          <button aria-label="Go outside" className="fixed right-3 bottom-24 z-30 h-11 px-4 rounded-full bg-emerald-600 text-white font-black">🚪 Outside</button>
        </>
      )}
      <nav className="fixed bottom-3 inset-x-3 z-50 h-16 rounded-full bg-white shadow-xl flex items-center justify-around">
        {["Home", "Map", "Play", "Gram", "Phone"].map((l) => <button key={l} aria-label={l} onClick={() => l === "Phone" && setPhone(true)} className="font-bold text-sm">{l}</button>)}
      </nav>
      {phone && <DemoPhone me="00000000-0000-0000-0000-000000000000" start="home" onClose={() => setPhone(false)} onMetro={() => {}} />}
      {run && <Walkthrough tour={tour} onDone={() => setRun(false)} />}
    </main>
  );
}
