import "server-only";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";

export type ThreadPrefs = {
  muted: boolean;
  pinned: boolean;
  hidden: boolean;
  autoDeleteTtl: number;
};

function pinKey(threadId: string, type: ThreadType): string {
  return type === ThreadType.Group ? `g${threadId}` : `u${threadId}`;
}

function stripPinPrefix(raw: string): string {
  const s = String(raw || "");
  if (s.startsWith("g") || s.startsWith("u")) return s.slice(1);
  return s;
}

/** Build a set of raw threadIds that are pinned on this nick. */
export async function fetchPinnedThreadIdSet(api: API): Promise<Set<string>> {
  try {
    const res = await api.getPinConversations();
    const out = new Set<string>();
    for (const raw of res.conversations ?? []) {
      const id = stripPinPrefix(String(raw));
      if (id) out.add(id);
    }
    return out;
  } catch {
    return new Set();
  }
}

/** Soft-fetch mute / pin / hide / auto-delete for one thread. */
export async function fetchThreadPrefs(
  api: API,
  threadId: string,
  type: ThreadType,
): Promise<ThreadPrefs> {
  const prefs: ThreadPrefs = {
    muted: false,
    pinned: false,
    hidden: false,
    autoDeleteTtl: 0,
  };

  const [muteRes, pinRes, hiddenRes, ttlRes] = await Promise.allSettled([
    api.getMute(),
    api.getPinConversations(),
    api.getHiddenConversations(),
    api.getAutoDeleteChat(),
  ]);

  if (muteRes.status === "fulfilled") {
    const entries =
      type === ThreadType.Group
        ? muteRes.value.groupChatEntries
        : muteRes.value.chatEntries;
    prefs.muted = (entries ?? []).some(
      (e) => String(e.id) === threadId && Number(e.duration) !== 0,
    );
  }

  if (pinRes.status === "fulfilled") {
    const key = pinKey(threadId, type);
    prefs.pinned = (pinRes.value.conversations ?? []).some((raw) => {
      const id = String(raw);
      return id === key || stripPinPrefix(id) === threadId;
    });
  }

  if (hiddenRes.status === "fulfilled") {
    prefs.hidden = (hiddenRes.value.threads ?? []).some(
      (t) =>
        String(t.thread_id) === threadId &&
        Boolean(t.is_group) === (type === ThreadType.Group),
    );
  }

  if (ttlRes.status === "fulfilled") {
    const hit = (ttlRes.value.convers ?? []).find(
      (c) =>
        String(c.destId) === threadId &&
        Boolean(c.isGroup) === (type === ThreadType.Group),
    );
    if (hit && typeof hit.ttl === "number") {
      prefs.autoDeleteTtl = hit.ttl;
    }
  }

  return prefs;
}
