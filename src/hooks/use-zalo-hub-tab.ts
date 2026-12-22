"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  parseZaloHubTab,
  type ParseZaloHubTabOpts,
  type ZaloHubTab,
} from "@/lib/zalo-desk/branch-slot";

export const CHAT_TAB_EVENT = "wewin-chat-tab";

export function openZaloHubTab(next: ZaloHubTab) {
  window.history.replaceState(null, "", `/zalo?tab=${next}`);
  window.dispatchEvent(new CustomEvent(CHAT_TAB_EVENT, { detail: next }));
}

export function useZaloHubTab(
  opts: ParseZaloHubTabOpts,
  initialTab?: ZaloHubTab,
) {
  const searchParams = useSearchParams();
  const parsed = useMemo(
    () => parseZaloHubTab(searchParams.get("tab") ?? initialTab, opts),
    // opts is rebuilt each render by callers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchParams, initialTab, opts.canOa, opts.canCampus, opts.campus, opts.canPersonalDesk, opts.canMessenger, opts.canHistory],
  );
  const [tab, setTab] = useState(parsed);

  useEffect(() => {
    setTab(parsed);
  }, [parsed]);

  useEffect(() => {
    function onTab(event: Event) {
      const next = (event as CustomEvent<string>).detail;
      setTab(parseZaloHubTab(next, opts));
    }
    window.addEventListener(CHAT_TAB_EVENT, onTab);
    return () => window.removeEventListener(CHAT_TAB_EVENT, onTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.canOa, opts.canCampus, opts.campus, opts.canPersonalDesk, opts.canMessenger, opts.canHistory]);

  return tab;
}
