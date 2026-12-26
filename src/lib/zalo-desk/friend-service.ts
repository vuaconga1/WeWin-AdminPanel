import "server-only";
import type { API } from "zca-js";
import { withSyncTimeout } from "./sync-timeout";

export type DeskFriend = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  phone: string | null;
};
export type Relation = "self" | "friend" | "sent" | "received" | "available" | "restricted";
export const bounded = <T>(call: Promise<T>) => withSyncTimeout(call, 12000);
const directories = new WeakMap<API, { until: number; items: Promise<DeskFriend[]> }>();

export function foldName(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").trim();
}

export function friendDirectory(api: API) {
  const cached = directories.get(api);
  if (cached && cached.until > Date.now()) return cached.items;
  const items = bounded(api.getAllFriends())
    .then((rows) =>
      rows
        .filter((row) => row.userId)
        .map((row) => ({
          id: String(row.userId),
          displayName: row.displayName || row.zaloName || String(row.userId),
          avatarUrl: row.avatar || null,
          phone: row.phoneNumber || null,
        })),
    )
    .catch((error) => {
      directories.delete(api);
      throw error;
    });
  directories.set(api, { until: Date.now() + 60000, items });
  return items;
}

async function sentRequests(api: API) {
  try {
    return await bounded(api.getSentFriendRequest());
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === 112) return {};
    throw error;
  }
}

const relations = new WeakMap<API, Map<string, { value: Relation; until: number }>>();
export function rememberRelation(api: API, uid: string, value: Relation) {
  const entries = relations.get(api) ?? new Map();
  if (entries.size >= 500) entries.clear();
  entries.set(uid, { value, until: Date.now() + 15000 });
  relations.set(api, entries);
}
export async function readRelation(api: API, uid: string) {
  const cached = relations.get(api)?.get(uid);
  if (cached && cached.until > Date.now()) return cached.value;
  const value = await relationship(api, uid);
  rememberRelation(api, uid, value);
  return value;
}
export async function relationship(api: API, uid: string): Promise<Relation> {
  if (uid === api.getOwnId()) return "self";
  const status = await bounded(api.getFriendRequestStatus(uid));
  if (
    ![status.is_friend, status.is_requested, status.is_requesting].every(
      (value) => value === 0 || value === 1,
    )
  ) {
    throw new Error("UNKNOWN_FRIEND_STATUS");
  }
  if (status.is_friend) return "friend";
  if (status.is_requested || status.is_requesting) {
    const sent = await sentRequests(api);
    return Object.values(sent).some((row) => String(row.userId) === uid) ? "sent" : "received";
  }
  return "available";
}

export async function friendRequests(api: API) {
  const [sent, received] = await Promise.all([
    sentRequests(api),
    bounded(api.getFriendRecommendations()),
  ]);
  return {
    sent: Object.values(sent).map((row) => ({
      id: String(row.userId),
      name: row.displayName || row.zaloName,
      message: row.fReqInfo?.message,
    })),
    received: received.recommItems
      .map((item) => item.dataInfo)
      .filter((row) => row?.recommType === 2)
      .map((row) => ({
        id: String(row.userId),
        name: row.displayName || row.zaloName,
        message: row.recommInfo?.message,
      })),
  };
}

// Rate windows and pending actions belong to the live Zalo session shared by Desk operators.
const pending = new WeakMap<API, Set<string>>();
export function lockFriendAction(api: API, uid: string) {
  const peers = pending.get(api) ?? new Set<string>();
  if (peers.has(uid)) return null;
  peers.add(uid);
  pending.set(api, peers);
  return () => { peers.delete(uid); };
}

const windows = new WeakMap<API, Map<string, number[]>>();
export function allowDeskAction(api: API, key: string, max: number, windowMs: number) {
  const now = Date.now();
  const entries = windows.get(api) ?? new Map<string, number[]>();
  windows.set(api, entries);
  const hits = (entries.get(key) ?? []).filter((time) => time > now - windowMs);
  if (hits.length >= max) return false;
  entries.set(key, [...hits, now]);
  const timer = setTimeout(() => {
    if (entries.get(key)?.at(-1) === now) entries.delete(key);
  }, windowMs);
  timer.unref();
  return true;
}

export function invalidateDirectory(api: API) {
  directories.delete(api);
  relations.delete(api);
}
