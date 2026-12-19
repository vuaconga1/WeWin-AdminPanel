"use client";

import { Loader2 } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const TRICKLE_MS = 160;
const MIN_VISIBLE_MS = 280;
const HIDE_MS = 220;
const STUCK_MS = 8000;

/**
 * Thin bar pinned under the sticky site header. Starts on an in-app link
 * click (or back/forward) and completes when the path or query string changes.
 */
export function NavigationProgress() {
  const pathname = usePathname();
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);
  const runningRef = useRef(false);
  const startedAtRef = useRef(0);
  const pathnameRef = useRef(pathname);
  const startKeyRef = useRef("");
  const trickleRef = useRef<number | null>(null);
  const hideRef = useRef<number | null>(null);
  const stuckRef = useRef<number | null>(null);
  const urlWatchRef = useRef<number | null>(null);

  function clearTimers() {
    if (trickleRef.current != null) window.clearInterval(trickleRef.current);
    if (hideRef.current != null) window.clearTimeout(hideRef.current);
    if (stuckRef.current != null) window.clearTimeout(stuckRef.current);
    if (urlWatchRef.current != null) window.clearInterval(urlWatchRef.current);
    trickleRef.current = null;
    hideRef.current = null;
    stuckRef.current = null;
    urlWatchRef.current = null;
  }

  function urlKey() {
    return window.location.pathname + window.location.search;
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
    if (urlWatchRef.current != null) window.clearInterval(urlWatchRef.current);
    trickleRef.current = null;
    stuckRef.current = null;
    urlWatchRef.current = null;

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
    startKeyRef.current = urlKey();
    setVisible(true);
    setProgress(12);
    urlWatchRef.current = window.setInterval(() => {
      if (urlKey() !== startKeyRef.current) finish();
    }, 50);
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
      if (anchor.getAttribute("data-nav-progress") === "off") return;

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
    <>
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
      {visible && progress < 100 ? (
        <div
          className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-wewin-bg/35 backdrop-blur-[1px]"
          role="status"
          aria-live="polite"
          aria-label="Đang tải trang"
        >
          <div className="flex flex-col items-center rounded-2xl border border-wewin-border/80 bg-white/95 px-6 py-5 shadow-sm">
            <Loader2
              className="h-8 w-8 text-wewin-navy motion-safe:animate-spin"
              aria-hidden
            />
            <p className="mt-2 text-sm font-medium text-zinc-500">Đang tải…</p>
          </div>
        </div>
      ) : null}
    </>
  );
}
