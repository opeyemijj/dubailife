"use client";

// How often a 3D scene redraws. Every <Canvas> is frameloop="demand" with one of these inside: it asks for frames
// itself, at full speed while you're touching, dragging or pressing keys, at `idle` frames a second when you're just
// looking (a calm scene: your home, the street, the wardrobe; games and journeys pass 60), and at a crawl when you've
// switched to another window. The graphics chip is shared by every tab, so a scene drawing 60 times a second for
// nobody slowed the player's other tabs down. Animations use the frame's delta, so they keep their speed, just
// fewer frames. A hidden tab draws nothing at all (the browser stops animation frames).

import { useEffect } from "react";
import { useThree } from "@react-three/fiber";

/** Frames a second while you're doing something / just looking / in another window. */
const ACTIVE = 60, AWAY = 8;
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

/** Inside a frameloop="demand" Canvas: draws at full speed while you're active, `idle` fps otherwise. */
export function AdaptiveFrames({ idle = 30 }: { idle?: number }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    wire();
    let raf = 0, last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const fps = away ? AWAY : now - lastInput < ACTIVE_MS ? ACTIVE : idle;
      // A little slack so 60 isn't skipped every other frame on a 60 Hz screen.
      if (fps >= ACTIVE || now - last >= 1000 / fps - 2) { last = now; invalidate(); }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [invalidate, idle]);
  return null;
}
