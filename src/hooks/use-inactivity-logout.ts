"use client";

import { useEffect, useRef } from "react";

/** Auto-logout after this much idle time on the client. */
export const INACTIVITY_LOGOUT_MS = 10 * 60 * 1000;

const ACTIVITY_THROTTLE_MS = 1000;

const ACTIVITY_EVENTS = [
  "mousedown",
  "mousemove",
  "keydown",
  "scroll",
  "touchstart",
  "click",
  "wheel",
] as const;

/**
 * After `timeoutMs` with no user interaction, POST /api/logout and send the
 * user to /login. Client-only — no origin polling.
 */
export function useInactivityLogout(
  enabled = true,
  timeoutMs: number = INACTIVITY_LOGOUT_MS,
) {
  const lastActivityRef = useRef(Date.now());
  const loggingOutRef = useRef(false);

  useEffect(() => {
    if (!enabled || timeoutMs <= 0) return;

    let timerId: ReturnType<typeof setTimeout> | null = null;
    let throttleUntil = 0;

    async function logout() {
      if (loggingOutRef.current) return;
      loggingOutRef.current = true;
      if (timerId != null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      try {
        await fetch("/api/logout", {
          method: "POST",
          credentials: "include",
          redirect: "manual",
        });
      } catch {
        /* still redirect to login */
      }
      window.location.replace("/login?reason=idle");
    }

    function schedule() {
      if (timerId != null) window.clearTimeout(timerId);
      const remaining = timeoutMs - (Date.now() - lastActivityRef.current);
      if (remaining <= 0) {
        void logout();
        return;
      }
      timerId = window.setTimeout(() => {
        void logout();
      }, remaining);
    }

    function markActivity() {
      if (loggingOutRef.current) return;
      const now = Date.now();
      if (now < throttleUntil) return;
      throttleUntil = now + ACTIVITY_THROTTLE_MS;
      lastActivityRef.current = now;
      schedule();
    }

    function onVisibility() {
      if (document.visibilityState !== "visible" || loggingOutRef.current) {
        return;
      }
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        void logout();
        return;
      }
      schedule();
    }

    lastActivityRef.current = Date.now();
    schedule();

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, markActivity, {
        capture: true,
        passive: true,
      });
    }
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (timerId != null) window.clearTimeout(timerId);
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, markActivity, true);
      }
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, timeoutMs]);
}
