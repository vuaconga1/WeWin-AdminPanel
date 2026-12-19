import { syncDeskAliases } from "@/lib/zalo-desk/alias-sync";
import "server-only";
import { ZaloDeskThreadType } from "@prisma/client";
import type { API } from "zca-js";
import { prisma } from "@/lib/db";
import { publishDeskConversationUpsert } from "@/lib/zalo-desk/realtime";
import { isDeskSessionExpired } from "./session-error";
import { getLiveApi, restoreAccount, retireRejectedSession } from "@/lib/zalo-desk/session-manager";
import { toConversationDto } from "@/lib/zalo-desk/store";

/** Directory rows without Desk messages sink below real chats (stable epoch). */
function directorySortAt(): Date {
  return new Date(0);
}

const DIRECTORY_FRIEND_CAP = 80;
const DIRECTORY_GROUP_CAP = 100;
const UPDATE_CHUNK = 40;

const inflight = new Set<string>();

type DirectoryRow = {
  threadId: string;
  threadType: ZaloDeskThreadType;
  title: string;
  avatarUrl: string | null;
};

type ExistingRow = {
  id: string;
  threadId: string;
  threadType: ZaloDeskThreadType;
  title: string;
  avatarUrl: string | null;
  lastPreview: string;
  lastMessageAt: Date;
};

/**
 * Friend + group directory sync off the list response.
 * Does not bump lastMessageAt for threads that already have a preview.
 */
export function scheduleDirectorySync(accountId: string): void {
  if (inflight.has(accountId)) return;
  inflight.add(accountId);
  void runDirectorySync(accountId)
    .catch((err) => {
      console.warn("[zalo-desk] directory sync soft-fail", err);
    })
    .finally(() => {
      inflight.delete(accountId);
    });
}

async function runDirectorySync(accountId: string): Promise<void> {
  let api = getLiveApi(accountId);
  if (!api) {
    await restoreAccount(accountId).catch(() => false);
    api = getLiveApi(accountId);
  }
  if (!api) return;

  const incoming: DirectoryRow[] = [];
  try {
    incoming.push(...(await collectFriends(api)));
    incoming.push(...(await collectGroups(api)));
  } catch (error) {
    if (await retireRejectedSession(accountId, api, error)) return;
    throw error;
  }
  if (incoming.length === 0) return;

  const existing = await prisma.zaloDeskConversation.findMany({
    where: {
      accountId,
      threadId: { in: incoming.map((row) => row.threadId) },
    },
    select: {
      id: true,
      threadId: true,
      threadType: true,
      title: true,
      avatarUrl: true,
      lastPreview: true,
      lastMessageAt: true,
    },
  });
  const byThread = new Map(existing.map((row) => [row.threadId, row]));

  const titledGroups = await prisma.zaloDeskConversation.findMany({
    where: { accountId, threadType: ZaloDeskThreadType.GROUP },
    select: { title: true },
    take: 500,
  });
  const groupTitles = new Set(
    titledGroups
      .map((row) => row.title.trim().toLowerCase())
      .filter((title) => title.length >= 2),
  );

  const toCreate = incoming.filter((row) => {
    if (byThread.has(row.threadId)) return false;
    if (row.threadType !== ZaloDeskThreadType.GROUP) return true;
    const key = row.title.trim().toLowerCase();
    // One row per group name — another id form of the same group already exists.
    if (key.length >= 2 && groupTitles.has(key)) return false;
    return true;
  });
  if (toCreate.length > 0) {
    await prisma.zaloDeskConversation.createMany({
      data: toCreate.map((row) => ({
        accountId,
        threadId: row.threadId,
        threadType: row.threadType,
        title: row.title,
        avatarUrl: row.avatarUrl,
        lastMessageAt: directorySortAt(),
        lastPreview: "",
        unreadCount: 0,
      })),
      skipDuplicates: true,
    });
  }

  const updates: Array<{ id: string; data: ConversationUpdate }> = [];
  for (const row of incoming) {
    const current = byThread.get(row.threadId);
    if (!current) continue;
    const data = diffDirectoryUpdate(current, row);
    if (data) updates.push({ id: current.id, data });
  }

  for (let i = 0; i < updates.length; i += UPDATE_CHUNK) {
    const chunk = updates.slice(i, i + UPDATE_CHUNK);
    await prisma.$transaction(
      chunk.map((row) =>
        prisma.zaloDeskConversation.update({
          where: { id: row.id },
          data: row.data,
        }),
      ),
    );
  }

  const touchedThreadIds = [
    ...toCreate.map((row) => row.threadId),
    ...updates.map((row) => {
      const match = incoming.find((item) => byThread.get(item.threadId)?.id === row.id);
      return match?.threadId ?? "";
    }),
  ].filter(Boolean);

  if (toCreate.some(row => row.threadType === "USER")) void syncDeskAliases(accountId, api, true);
  if (touchedThreadIds.length === 0) return;
  const fresh = await prisma.zaloDeskConversation.findMany({
    where: { accountId, threadId: { in: touchedThreadIds } },
  });
  for (const row of fresh) {
    publishDeskConversationUpsert(toConversationDto(row));
  }
}

type ConversationUpdate = Parameters<
  typeof prisma.zaloDeskConversation.update
>[0]["data"];

function diffDirectoryUpdate(
  current: ExistingRow,
  row: DirectoryRow,
): ConversationUpdate | null {
  const data: ConversationUpdate = {};
  if (current.title !== row.title) data.title = row.title;
  if (row.avatarUrl && row.avatarUrl !== current.avatarUrl) {
    data.avatarUrl = row.avatarUrl;
  }
  if (current.threadType !== row.threadType) data.threadType = row.threadType;
  if (current.lastPreview === "" && current.lastMessageAt.getTime() !== 0) {
    data.lastMessageAt = directorySortAt();
  }
  return Object.keys(data).length > 0 ? data : null;
}

async function collectFriends(api: API): Promise<DirectoryRow[]> {
  try {
    const ownId = String(api.getOwnId?.() ?? "");
    const friends = await api.getAllFriends();
    if (!Array.isArray(friends)) return [];
    const rows: DirectoryRow[] = [];
    for (const friend of friends.slice(0, DIRECTORY_FRIEND_CAP)) {
      const threadId = String(friend.userId ?? "");
      if (!threadId || (ownId && threadId === ownId)) continue;
      rows.push({
        threadId,
        threadType: ZaloDeskThreadType.USER,
        title: String(friend.displayName || friend.zaloName || threadId).slice(0, 120),
        avatarUrl: String(friend.avatar || "").trim() || null,
      });
    }
    return rows;
  } catch (err) {
    if (isDeskSessionExpired(err)) throw err;
    console.warn("[zalo-desk] friend directory sync soft-fail", err);
    return [];
  }
}

async function collectGroups(api: API): Promise<DirectoryRow[]> {
  try {
    type GroupDirRow = {
      groupId: string;
      name?: string;
      avt?: string;
      fullAvt?: string;
    };
    let groups: GroupDirRow[] = [];

    try {
      const groupRes = await api.getGroupListV3({
        page: 1,
        count: DIRECTORY_GROUP_CAP,
      });
      if (Array.isArray(groupRes?.groups) && groupRes.groups.length > 0) {
        groups = groupRes.groups as GroupDirRow[];
      }
    } catch (err) {
      if (isDeskSessionExpired(err)) throw err;
      console.warn("[zalo-desk] getGroupListV3 soft-fail, trying getAllGroups", err);
    }

    if (groups.length === 0) {
      const all = await api.getAllGroups();
      const ids = Object.keys(all?.gridVerMap ?? {}).slice(0, DIRECTORY_GROUP_CAP);
      for (let i = 0; i < ids.length; i += 20) {
        const chunk = ids.slice(i, i + 20);
        try {
          const info = await api.getGroupInfo(chunk);
          const map = info?.gridInfoMap ?? {};
          for (const id of chunk) {
            const group = map[id];
            groups.push({
              groupId: id,
              name: group?.name,
              avt: group?.avt,
              fullAvt: group?.fullAvt,
            });
          }
        } catch (err) {
          console.warn("[zalo-desk] getGroupInfo chunk soft-fail", err);
          for (const id of chunk) groups.push({ groupId: id });
        }
      }
    }

    return groups.slice(0, DIRECTORY_GROUP_CAP).flatMap((group) => {
      const threadId = String(group.groupId ?? "");
      if (!threadId) return [];
      return [
        {
          threadId,
          threadType: ZaloDeskThreadType.GROUP,
          title: String(group.name || threadId).slice(0, 120),
          avatarUrl: String(group.fullAvt || group.avt || "").trim() || null,
        },
      ];
    });
  } catch (err) {
    if (isDeskSessionExpired(err)) throw err;
    console.warn("[zalo-desk] group directory sync soft-fail", err);
    return [];
  }
}
