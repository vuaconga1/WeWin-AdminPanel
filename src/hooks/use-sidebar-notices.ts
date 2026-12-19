"use client";

import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import { cachedFetch, invalidateCache, peekCache } from "@/lib/client-cache";
import { canSee } from "@/lib/page-access";
import { SIDEBAR_NOTICES_EVENT } from "@/lib/sidebar-notices-events";
import type { SidebarNotices } from "@/lib/sidebar-notices-types";
import { installTabNotification } from "@/lib/tab-notification";
import { ZALO_SOCKET_PATH } from "@/lib/zalo/realtime-events";

const TTL_MS = 45_000;
const POLL_MS = 60_000;
const MIN_REFRESH_GAP_MS = 2_000;
type Source = "tickets" | "zaloOa" | "zaloDesk";

async function fetchNotices() {
  const res = await fetch("/api/sidebar-notices", {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error("NOTICES_FAILED");
  return (await res.json()) as SidebarNotices;
}

export function useSidebarNotices(userId: string, role: string, pages: string[]) {
  const permissions = pages.join(",");
  const key = `/api/sidebar-notices:${userId}:${role}:${permissions}`;
  const [notices, setNotices] = useState(() => peekCache<SidebarNotices>(key));

  useEffect(() => {
    let cancelled = false;
    let socket: Socket | undefined;
    let queued: number | undefined;
    let previous = peekCache<SidebarNotices>(key);
    let loading = false;
    let needsRefresh = false;
    let lastLoadStarted = 0;
    const viewer = { pages: permissions.split(",") };
    const tab = canSee(viewer, "tickets") || canSee(viewer, "zalo") ? installTabNotification(userId) : null;
    const hasZalo = canSee(viewer, "zalo");
    const announced = new Set<Source>();

    async function load() {
      if (loading || queued !== undefined) return;
      loading = true;
      lastLoadStarted = Date.now();
      try {
        const body = await cachedFetch(key, fetchNotices, TTL_MS);
        // Paint the snapshot while a later mutation queues the next refresh.
        if (cancelled) return;
        // A first snapshot is a baseline. Compare sources separately so reading
        // a ticket can't cancel out a new message (or vice versa).
        if (previous && tab && (
          (!announced.has("tickets") &&
            (body.tickets.work > previous.tickets.work || body.tickets.news > previous.tickets.news)) ||
          (hasZalo && !announced.has("zaloOa") && body.zaloOa > previous.zaloOa) ||
          (hasZalo && !announced.has("zaloDesk") && body.zaloDesk > previous.zaloDesk)
        )) tab.show();
        previous = body;
        announced.clear();
        setNotices(body);
      } catch {
        // Leave the last good baseline intact during network failures.
      } finally {
        loading = false;
        if (!cancelled && needsRefresh) refresh();
      }
    }

    function refresh() {
      needsRefresh = true;
      if (loading || queued !== undefined) return;
      queued = window.setTimeout(() => {
        queued = undefined;
        needsRefresh = false;
        invalidateCache(key);
        void load();
      }, Math.max(250, lastLoadStarted + MIN_REFRESH_GAP_MS - Date.now()));
    }

    function onVisible() {
      if (!document.hidden) void load();
    }

    void load();
    if (tab) {
      void import("socket.io-client").then(({ io }) => {
        if (cancelled) return;
        // A separate namespace uses the existing transport without joining
        // Zalo inbox rooms or receiving any messages on unrelated pages.
        socket = io("/notices", { path: ZALO_SOCKET_PATH, withCredentials: true });
        socket.on("notice:new", (source: Source) => {
          if (source !== "tickets" && !(hasZalo && (source === "zaloOa" || source === "zaloDesk"))) return;
          announced.add(source);
          tab.show();
          refresh();
        });
        let disconnected = false;
        socket.on("disconnect", () => { disconnected = true; });
        socket.on("connect_error", () => { disconnected = true; });
        socket.on("connect", () => {
          if (disconnected) refresh();
          disconnected = false;
        });
      }).catch(() => { /* Counts still work without Socket.IO. */ });
    }

    const timer = window.setInterval(() => {
      if (!document.hidden || (tab && !socket?.connected)) void load();
    }, POLL_MS);
    window.addEventListener(SIDEBAR_NOTICES_EVENT, refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(queued);
      window.clearInterval(timer);
      window.removeEventListener(SIDEBAR_NOTICES_EVENT, refresh);
      document.removeEventListener("visibilitychange", onVisible);
      socket?.disconnect();
      tab?.dispose();
    };
  }, [key, userId, permissions]);

  return notices;
}
