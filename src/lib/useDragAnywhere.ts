"use client";

// Lets a floating widget (the live Space bar) be dragged anywhere on screen, so you can see what's under it.
// Press and move more than a few pixels to drag; a plain tap still taps the button underneath. The spot is remembered
// on this device (per `key`) and always kept on screen, even after the window is resized or rotated.

import { useCallback, useEffect, useRef, useState } from "react";

type Offset = { x: number; y: number };
const MOVE_PX = 6;
const EDGE = 4;

const read = (key: string): Offset => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) return { x: v.x, y: v.y };
  } catch { /* storage blocked */ }
  return { x: 0, y: 0 };
};

/** Returns a ref for the widget, its offset from where it normally sits, and handlers for the element you grab. */
export function useDragAnywhere<T extends HTMLElement>(key: string) {
  const ref = useRef<T | null>(null);
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const live = useRef<Offset>({ x: 0, y: 0 });
  const justDragged = useRef(false);

  // Keep the widget inside the window: shift the offset by however far its box sticks out.
  const clamp = useCallback((o: Offset): Offset => {
    const el = ref.current;
    if (!el || typeof window === "undefined") return o;
    const r = el.getBoundingClientRect();
    const baseL = r.left - live.current.x, baseT = r.top - live.current.y;
    const minX = EDGE - baseL, maxX = window.innerWidth - EDGE - r.width - baseL;
    const minY = EDGE - baseT, maxY = window.innerHeight - EDGE - r.height - baseT;
    return {
      x: Math.round(Math.min(Math.max(o.x, minX), Math.max(minX, maxX))),
      y: Math.round(Math.min(Math.max(o.y, minY), Math.max(minY, maxY))),
    };
  }, []);

  const apply = useCallback((o: Offset) => { live.current = o; setOffset(o); }, []);

  // Where you left it last time, as soon as the widget is on screen and can be measured.
  const attach = useCallback((el: T | null) => {
    ref.current = el;
    if (el) apply(clamp(read(key)));
  }, [key, apply, clamp]);

  useEffect(() => {
    const onResize = () => { if (ref.current) apply(clamp(live.current)); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [apply, clamp]);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const start = { x: e.clientX, y: e.clientY }, from = live.current;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < MOVE_PX) return;
      if (!moved) { moved = true; setDragging(true); }
      ev.preventDefault();
      apply(clamp({ x: from.x + dx, y: from.y + dy }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (!moved) return;
      setDragging(false);
      justDragged.current = true;
      setTimeout(() => { justDragged.current = false; }, 0);
      try { localStorage.setItem(key, JSON.stringify(live.current)); } catch { /* storage blocked */ }
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }, [key, apply, clamp]);

  // A drag that ends over a button must not also press it.
  const onClickCapture = useCallback((e: React.MouseEvent) => {
    if (justDragged.current) { e.preventDefault(); e.stopPropagation(); justDragged.current = false; }
  }, []);

  /** Double-tap the grip to put it back where it started. */
  const reset = useCallback(() => {
    apply({ x: 0, y: 0 });
    try { localStorage.removeItem(key); } catch { /* storage blocked */ }
  }, [key, apply]);

  return { attach, offset, dragging, handlers: { onPointerDown, onClickCapture }, reset };
}
