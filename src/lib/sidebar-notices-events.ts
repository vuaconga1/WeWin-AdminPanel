export const SIDEBAR_NOTICES_EVENT = "wewin-sidebar-notices-refresh";

/** Ask the sidebar to reload bell counts after a task or ticket change. */
export function refreshSidebarNotices() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SIDEBAR_NOTICES_EVENT));
}
