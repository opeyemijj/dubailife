"use client";

// How often a 3D scene redraws. Every <Canvas> is frameloop="demand" with one of these inside: it asks for frames
// itself, at full speed while you're touching, dragging or pressing keys, at `idle` frames a second when you're just
// looking (a calm scene: your home, the street, the wardrobe; games and journeys pass 60), and at a crawl when you've
// switched to another window. The graphics chip is shared by every tab, so a scene drawing 60 times a second for
// nobody slowed the player's other tabs down. Animations use the frame's delta, so they keep their speed, just
// fewer frames. A hidden tab draws nothing at all (the browser stops animation frames).

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { TIERS, stepDown, useTier } from "@/lib/quality";
import { canvasQuality } from "@/lib/device";
import { LiteScene } from "./LiteScene";

/** Frames a second in another window. */
const AWAY = 8;
/** How long after a touch, drag or key it stays at full speed. */
const ACTIVE_MS = 2500;

let lastInput = 0;
let away = false;
let wired = false;
function wire() {
  if (wired || typeof window === "undefined") return;
  wired = true;
  const input = () => { lastInput = performance.now(); away = false; };
  for (const e of ["pointerdown", "pointermove", "wheel", "keydown", "touchstart", "touchmove"]) window.addEventListener(e, input, { passive: true, capture: true });
  window.addEventListener("blur", () => { away = true; });
  window.addEventListener("focus", () => { away = false; lastInput = performance.now(); });
  lastInput = performance.now();
}

/** Shown once a visit when Auto turns the graphics down. */
let toldStepDown = false;

/**
 * Inside a frameloop="demand" Canvas: draws at full speed while you're active, `idle` fps otherwise, within what the
 * graphics tier allows (lib/quality: Saver draws 30 a second at most, and fewer while you're just looking). On Auto it
 * also watches whether the phone keeps up: asked for 60 a second while you play and getting under 32 for 5 seconds
 * running, it turns the graphics down a step (fewer pixels at once, the rest when the next scene opens).
 */
export function AdaptiveFrames({ idle = 30 }: { idle?: number }) {
  const invalidate = useThree((s) => s.invalidate);
  const setDpr = useThree((s) => s.setDpr);
  const tier = useTier();
  const frames = useRef(0);
  useFrame(() => { frames.current++; });

  // A tier change (Settings, or a step down): the new resolution now.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setDpr(canvasQuality().dpr);
  }, [tier, setDpr]);

  useEffect(() => {
    wire();
    const t = TIERS[tier];
    const active = t.activeFps;
    // A game asks for every frame (60); it gets the tier's most. A calm scene: the tier's idle rate at most.
    const rest = idle >= 60 ? active : Math.min(idle, t.idleFps);
    let raf = 0, last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const fps = away ? AWAY : now - lastInput < ACTIVE_MS ? active : rest;
      // A little slack so 60 isn't skipped every other frame on a 60 Hz screen.
      if (fps >= 60 || now - last >= 1000 / fps - 2) { last = now; invalidate(); }
    };
    raf = requestAnimationFrame(tick);
    // Keeping up? Checked each second, after the scene has had a few seconds to load.
    let slow = 0, since = performance.now();
    const opened = performance.now();
    frames.current = 0;
    const watch = setInterval(() => {
      const now = performance.now(), got = (frames.current * 1000) / (now - since);
      frames.current = 0; since = now;
      const wanted = away || document.hidden ? 0 : now - lastInput < ACTIVE_MS || idle >= 60 ? active : 0;
      if (now - opened < 4000 || wanted < 60) { slow = 0; return; }
      slow = got < 32 ? slow + 1 : 0;
      if (slow >= 5) {
        slow = 0;
        const next = stepDown();
        if (next && !toldStepDown) {
          toldStepDown = true;
          window.dispatchEvent(new CustomEvent("dubai:toast", { detail: `🔋 Graphics set to ${next === "saver" ? "Battery saver" : "Balanced"} so it runs smoothly. Change it in Settings.` }));
        }
      }
    }, 1000);
    return () => { cancelAnimationFrame(raf); clearInterval(watch); };
  }, [invalidate, idle, tier]);
  // Low graphics: matte surfaces, two lamps, no sparkles.
  return <LiteScene />;
}
