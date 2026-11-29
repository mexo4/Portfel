"use client";

import { useEffect } from "react";
import { ACTIVITY_HEARTBEAT_MS } from "@/lib/security-settings";

/** Shared between tabs, so work in one tab keeps the others signed in. */
const STORAGE_KEY = "mexo.last-activity";
// Not "scroll": the app scrolls on its own too. The wheel and a finger cover the user's scrolling.
const INPUT_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "touchmove"] as const;

/**
 * Signs out after the chosen time without a click, key, pointer move, wheel or touch. It also tells the
 * server about real activity (at most once a minute), which ends an idle session even if this tab
 * was closed or asleep.
 */
export default function IdleLogout({ minutes }: { minutes: number | null }) {
  useEffect(() => {
    if (!minutes) return;
    const limit = minutes * 60_000;
    let ownLast = Date.now();
    let lastWrite = 0;
    let lastBeat = 0;
    let isLeaving = false;

    const lastActivity = () => {
      try {
        return Math.max(ownLast, Number(window.localStorage.getItem(STORAGE_KEY)) || 0);
      } catch {
        return ownLast;
      }
    };
    const signOut = async () => {
      if (isLeaving) return;
      isLeaving = true;
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
      window.location.replace("/login?powod=bezczynnosc");
    };
    const check = () => {
      if (Date.now() - lastActivity() < limit) return false;
      void signOut();
      return true;
    };
    const remember = () => {
      const now = Date.now();
      ownLast = now;
      if (now - lastWrite > 5_000) {
        lastWrite = now;
        try {
          window.localStorage.setItem(STORAGE_KEY, String(now));
        } catch { /* A private window: this tab still keeps its own time. */ }
      }
      if (now - lastBeat > ACTIVITY_HEARTBEAT_MS) {
        lastBeat = now;
        void fetch("/api/auth/activity", { method: "POST", credentials: "same-origin" })
          .then((response) => { if (response.status === 401) void signOut(); })
          .catch(() => undefined);
      }
    };
    // Checked before the input counts: the first move after a night's sleep must not restart the clock.
    const onInput = () => { if (!isLeaving && !check()) remember(); };

    // Loading the page is activity; the server has just accepted the session.
    remember();
    for (const name of INPUT_EVENTS) window.addEventListener(name, onInput, { passive: true, capture: true });
    const timer = window.setInterval(check, 10_000);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      for (const name of INPUT_EVENTS) window.removeEventListener(name, onInput, { capture: true });
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [minutes]);

  return null;
}
