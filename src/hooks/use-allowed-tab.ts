"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

/** Server page guards ensure at least one authorized tab. Derive before rendering or fetching. */
export function useAllowedTab<T extends string>(allowed: string[]) {
  const path = usePathname();
  const requested = useSearchParams().get("tab");
  const tab = requested && allowed.includes(requested) ? requested : allowed[0];
  useEffect(() => {
    if (requested !== tab) window.history.replaceState(null, "", path + "?tab=" + tab);
  }, [path, requested, tab]);
  function change(next: T) {
    if (allowed.includes(next)) window.history.replaceState(null, "", path + "?tab=" + next);
  }
  return [tab as T, change] as const;
}
