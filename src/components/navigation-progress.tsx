"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const TRICKLE_MS = 160;
const MIN_VISIBLE_MS = 280;
const HIDE_MS = 220;
const STUCK_MS = 8000;

/**
 * Thin bar pinned under the sticky site header. Starts on an in-app link
 * click (or back/forward) and completes when the App Router pathname changes.
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);
  const runningRef = useRef(false);
  const startedAtRef = useRef(0);
  const pathnameRef = useRef(pathname);
  const trickleRef = useRef<number | null>(null);
  const hideRef = useRef<number | null>(null);
  const stuckRef = useRef<number | null>(null);

  function clearTimers() {
    if (trickleRef.current != null) window.clearInterval(trickleRef.current);
    if (hideRef.current != null) window.clearTimeout(hideRef.current);
    if (stuckRef.current != null) window.clearTimeout(stuckRef.current);
    trickleRef.current = null;
    hideRef.current = null;
    stuckRef.current = null;
  }

  function reset() {
    runningRef.current = false;
    clearTimers();
    setVisible(false);
    setProgress(0);
  }

  function finish() {
    if (!runningRef.current) return;
    runningRef.current = false;
    if (trickleRef.current != null) window.clearInterval(trickleRef.current);
    if (stuckRef.current != null) window.clearTimeout(stuckRef.current);
    trickleRef.current = null;
    stuckRef.current = null;

    const wait = Math.max(0, MIN_VISIBLE_MS - (Date.now() - startedAtRef.current));
    hideRef.current = window.setTimeout(() => {
      setProgress(100);
      hideRef.current = window.setTimeout(() => {
        setVisible(false);
        hideRef.current = window.setTimeout(() => setProgress(0), HIDE_MS);
      }, HIDE_MS);
    }, wait);
  }

  function start() {
    clearTimers();
    runningRef.current = true;
    startedAtRef.current = Date.now();
    setVisible(true);
    setProgress(12);
    trickleRef.current = window.setInterval(() => {
      setProgress((current) => {
        if (current >= 90) return current;
        const step = current < 45 ? 9 : current < 75 ? 3 : 1;
        return Math.min(90, current + step);
      });
    }, TRICKLE_MS);
    stuckRef.current = window.setTimeout(reset, STUCK_MS);
  }

  useEffect(() => {
    if (pathnameRef.current === pathname) return;
    pathnameRef.current = pathname;
    finish();
    // finish is recreated each render and only reads refs + setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest("a");
      if (!anchor || anchor.hasAttribute("download")) return;
      const target = anchor.getAttribute("target");
      if (target && target !== "_self") return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;

      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (
        url.pathname === window.location.pathname &&
        url.search === window.location.search
      ) {
        return;
      }
      start();
    }

    function onPopState() {
      start();
    }

    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
      clearTimers();
    };
    // start/hide close over stable refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-16 z-50 h-0.5 overflow-hidden"
      role="progressbar"
      aria-label="Đang chuyển trang"
      aria-hidden={!visible}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={visible ? Math.round(progress) : 0}
    >
      <div
        className="h-full bg-wewin-gold shadow-[0_0_10px_rgb(212_175_55/0.85)] transition-[width,opacity] duration-200 ease-out"
        style={{ width: `${progress}%`, opacity: visible ? 1 : 0 }}
      />
    </div>
  );
}
