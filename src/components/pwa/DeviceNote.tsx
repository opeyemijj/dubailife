"use client";

// Once a visit, signed in: which phone and browser, and whether it's the installed app (public.note_device), for the
// install numbers in the back office (/admin/installs).

import { useEffect } from "react";
import { useCitizen } from "@/lib/citizenStore";
import { browser, inAppBrowser, isStandalone, platform } from "@/lib/browserKind";
import { supabase } from "@/lib/supabase/client";

const NOTED = "dl_device_noted";

export function DeviceNote() {
  const { citizen } = useCitizen();
  const id = citizen?.id;
  useEffect(() => {
    if (!id) return;
    try { if (sessionStorage.getItem(NOTED) === id) return; sessionStorage.setItem(NOTED, id); } catch { /* storage blocked */ }
    void supabase().rpc("note_device", { p_platform: platform(), p_browser: browser(), p_app: inAppBrowser(), p_standalone: isStandalone() });
  }, [id]);
  return null;
}
