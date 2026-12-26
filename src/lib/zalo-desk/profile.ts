import "server-only";
import { withSyncTimeout } from "./sync-timeout";
import { ZaloDeskThreadType } from "@prisma/client";
import type { API } from "zca-js";
import { prisma } from "@/lib/db";
import {
  publishDeskConversationRemoved,
  publishDeskConversationUpsert,
} from "@/lib/zalo-desk/realtime";
import { toConversationDto } from "@/lib/zalo-desk/store";

const PROFILE_BACKFILL_MAX = 12;
const MEMBER_BATCH = 40;

export type DeskProfile = {
  id: string;
  displayName: string;
  avatarUrl: string | null;
};

function pickProfile(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  info: any,
  userId: string,
): { displayName: string | null; avatarUrl: string | null } | null {
  const map = info?.changed_profiles ?? info?.unchanged_profiles ?? {};
  const direct = map[userId] ?? map[`${userId}_0`];
  const fallback =
    !direct && typeof map === "object"
      ? Object.values(map).find(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (p: any) => String(p?.userId ?? p?.uid ?? "") === userId,
        )
      : null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const profile = (direct ?? fallback) as any;
  if (!profile || typeof profile !== "object") return null;
  const displayName =
    String(profile.displayName || profile.zaloName || profile.dName || "").trim() ||
    null;
  const avatarUrl =
    String(profile.avatar || profile.avatar_25 || "").trim() || null;
  return { displayName, avatarUrl };
}

export async function fetchUserProfile(
  api: API,
  userId: string,
): Promise<{ displayName: string | null; avatarUrl: string | null } | null> {
  try {
    const info = await withSyncTimeout(api.getUserInfo(userId), 8000);
    return pickProfile(info, userId);
  } catch {
    try {
      const urls = await withSyncTimeout(api.getAvatarUrlProfile(userId), 8000);
      const avatarUrl = String(urls?.[userId]?.avatar || "").trim() || null;
      return avatarUrl ? { displayName: null, avatarUrl } : null;
    } catch {
      return null;
    }
  }
}

export async function fetchGroupProfile(
  api: API,
  groupId: string,
): Promise<{
  displayName: string | null;
  avatarUrl: string | null;
  memberCount: number | null;
} | null> {
  try {
    const info = await withSyncTimeout(api.getGroupInfo(groupId), 8000);
    const g = info?.gridInfoMap?.[groupId];
    if (!g) return null;
    const displayName = String(g.name || "").trim() || null;
    const avatarUrl = String(g.fullAvt || g.avt || "").trim() || null;
    const memberCount =
      typeof g.totalMember === "number" && g.totalMember > 0
        ? g.totalMember
        : Array.isArray(g.memVerList)
          ? g.memVerList.length
          : null;
    return { displayName, avatarUrl, memberCount };
  } catch {
    return null;
  }
}

function memVerToUid(raw: string): string {
  const s = String(raw || "");
  const idx = s.lastIndexOf("_");
  return idx > 0 ? s.slice(0, idx) : s;
}

/** Batch-resolve display names + avatars for Zalo user ids. */
export async function fetchMemberProfiles(
  api: API,
  memberIds: string[],
  onFailure?: (error: unknown) => Promise<boolean>,
): Promise<DeskProfile[]> {
  const unique = [
    ...new Set(memberIds.map((id) => String(id || "").trim()).filter(Boolean)),
  ];
  if (unique.length === 0) return [];

  const byId = new Map<string, DeskProfile>();

  for (let i = 0; i < unique.length; i += MEMBER_BATCH) {
    const batch = unique.slice(i, i + MEMBER_BATCH);
    try {
      const res = await withSyncTimeout(api.getGroupMembersInfo(batch), 8000);
      for (const [key, p] of Object.entries(res?.profiles ?? {})) {
        const id = memVerToUid(String(p?.id || key || "").trim());
        if (!id) continue;
        byId.set(id, {
          id,
          displayName: String(p.displayName || p.zaloName || id).slice(0, 120),
          avatarUrl: String(p.avatar || "").trim() || null,
        });
      }
    } catch (error) {
      if (await onFailure?.(error)) break;
    }
    const missing = batch.filter(id => !byId.has(id) || byId.get(id)?.displayName === id);
    if (missing.length) {
      try {
        const info = await withSyncTimeout(api.getUserInfo(missing), 8000);
        for (const id of missing) {
          const picked = pickProfile(info, id);
          if (!picked) continue;
          byId.set(id, {
            id,
            displayName: (picked.displayName || id).slice(0, 120),
            avatarUrl: picked.avatarUrl,
          });
        }
      } catch (error) {
        if (await onFailure?.(error)) break;
      }
    }
  }

  return unique.map(
    (id) =>
      byId.get(id) ?? {
        id,
        displayName: id,
        avatarUrl: null,
      },
  );
}

export type DeskGroupSettings = {
  blockName: boolean;
  signAdminMsg: boolean;
  setTopicOnly: boolean;
  enableMsgHistory: boolean;
  joinAppr: boolean;
  lockCreatePost: boolean;
  lockCreatePoll: boolean;
  lockSendMsg: boolean;
  lockViewMember: boolean;
};

function mapGroupSettings(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  setting: any,
): DeskGroupSettings | null {
  if (!setting || typeof setting !== "object") return null;
  const on = (v: unknown) => Number(v) === 1 || v === true;
  return {
    blockName: on(setting.blockName),
    signAdminMsg: on(setting.signAdminMsg),
    setTopicOnly: on(setting.setTopicOnly),
    enableMsgHistory: on(setting.enableMsgHistory),
    joinAppr: on(setting.joinAppr),
    lockCreatePost: on(setting.lockCreatePost),
    lockCreatePoll: on(setting.lockCreatePoll),
    lockSendMsg: on(setting.lockSendMsg),
    lockViewMember: on(setting.lockViewMember),
  };
}

export async function fetchGroupDetail(
  api: API,
  groupId: string,
  opts?: { memberLimit?: number; memberPage?: number },
): Promise<{
  displayName: string | null;
  avatarUrl: string | null;
  memberCount: number;
  members: DeskProfile[];
  creatorId: string | null;
  adminIds: string[];
  settings: DeskGroupSettings | null;
  hasMoreMembers: boolean;
  ownId: string | null;
} | null> {
  const memberLimit = Math.min(Math.max(opts?.memberLimit ?? 40, 1), 80);
  const memberPage = Math.max(opts?.memberPage ?? 1, 1);
  const ownId = api.getOwnId() ? String(api.getOwnId()) : null;

  // Prefer V2: includes paged currentMems with avatars.
  try {
    const g = await withSyncTimeout(api.getGroupInfoV2(groupId, {
      mpage: memberPage,
      mcount: memberLimit,
      avatarSize: 120,
      memberAvatarSize: 120,
    }), 8000);
    if (g) {
      const currentMems = Array.isArray(g.currentMems) ? g.currentMems : [];
      let members: DeskProfile[] = currentMems
        .map((m) => ({
          id: String(m.id || "").trim(),
          displayName: String(m.dName || m.zaloName || m.id || "").slice(0, 120),
          avatarUrl: String(m.avatar || m.avatar_25 || "").trim() || null,
        }))
        .filter((m) => m.id);

      const idsFrom = (list: unknown) => Array.isArray(list)
        ? list.map(raw => memVerToUid(String(raw))).filter(id => /^[1-9]\d*$/.test(id)) : [];
      let ids = [...new Set([...idsFrom(g.memberIds), ...idsFrom(g.memVerList)])];
      const start = (memberPage - 1) * memberLimit;
      let memberCount = Math.max(Number(g.totalMember) || 0, ids.length, members.length);
      // Some V2 responses contain only a short preview, even when mcount is larger.
      if (ids.length < memberCount && members.length < Math.min(memberLimit, memberCount - start)) {
        try {
          const info = await withSyncTimeout(api.getGroupInfo(groupId), 8000);
          const full = idsFrom(info?.gridInfoMap?.[groupId]?.memVerList);
          if (full.length > ids.length) ids = [...new Set(full)];
          memberCount = Math.max(memberCount, ids.length);
        } catch {
          // Still expose the V2 page if the full directory is unavailable.
        }
      }
      const complete = ids.length >= memberCount && memberCount > 0;
      const pageIds = complete ? ids.slice(start, start + memberLimit) : members.map(m => m.id);
      const profiles = new Map(members.map(m => [m.id, m]));
      const missing = pageIds.filter(id => !profiles.has(id) || profiles.get(id)?.displayName === id);
      if (missing.length) {
        for (const profile of await fetchMemberProfiles(api, missing)) profiles.set(profile.id, profile);
      }
      members = pageIds.map(id => profiles.get(id)!);
      const hasMoreMembers = complete
        ? start + memberLimit < memberCount
        : Number(g.hasMoreMember) === 1 || (members.length > 0 && memberPage * members.length < memberCount);

      return {
        displayName: String(g.name || "").trim() || null,
        avatarUrl: String(g.fullAvt || g.avt || "").trim() || null,
        memberCount,
        members: members.slice(0, memberLimit),
        creatorId: g.creatorId ? String(g.creatorId) : null,
        adminIds: Array.isArray(g.adminIds)
          ? g.adminIds.map((id) => String(id))
          : [],
        settings: mapGroupSettings(g.setting),
        hasMoreMembers,
        ownId,
      };
    }
  } catch {
    /* fall through */
  }

  const basic = await fetchGroupProfile(api, groupId);
  if (!basic) return null;

  try {
    const info = await withSyncTimeout(api.getGroupInfo(groupId), 8000);
    const g = info?.gridInfoMap?.[groupId];
    const memVerIds = (g?.memVerList ?? [])
      .map((raw) => memVerToUid(String(raw)))
      .filter(Boolean);
    const pageIds = memVerIds.slice(
      (memberPage - 1) * memberLimit,
      memberPage * memberLimit,
    );
    const members = await fetchMemberProfiles(api, pageIds);
    return {
      displayName: basic.displayName,
      avatarUrl: basic.avatarUrl,
      memberCount: basic.memberCount ?? (memVerIds.length || members.length),
      members,
      creatorId: g?.creatorId ? String(g.creatorId) : null,
      adminIds: Array.isArray(g?.adminIds)
        ? g.adminIds.map((id) => String(id))
        : [],
      settings: mapGroupSettings(g?.setting),
      hasMoreMembers: memberPage * memberLimit < memVerIds.length,
      ownId,
    };
  } catch {
    return {
      displayName: basic.displayName,
      avatarUrl: basic.avatarUrl,
      memberCount: basic.memberCount ?? 0,
      members: [],
      creatorId: null,
      adminIds: [],
      settings: null,
      hasMoreMembers: false,
      ownId,
    };
  }
}

export async function enrichDeskConversationProfile(
  api: API,
  conversationId: string,
): Promise<void> {
  const row = await prisma.zaloDeskConversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      threadId: true,
      threadType: true,
      title: true,
      avatarUrl: true,
    },
  });
  if (!row) return;

  const isGroup = row.threadType === ZaloDeskThreadType.GROUP;
  const titleLooksLikeId = !row.title?.trim() || row.title === row.threadId;

  if (!isGroup && row.avatarUrl && !titleLooksLikeId) return;

  if (isGroup) {
    // Prefer detail: official avatar OR member faces for collage (Zalo groups
    // often have no custom group image — list must still show a collage).
    const detail = await fetchGroupDetail(api, row.threadId, {
      memberLimit: 4,
    });
    if (!detail) return;

    const nextTitle = detail.displayName
      ? detail.displayName.slice(0, 120)
      : undefined;
    const nextAvatar = detail.avatarUrl ? detail.avatarUrl : undefined;
    const titlePatch =
      nextTitle && nextTitle !== row.title ? { title: nextTitle } : {};
    const avatarPatch =
      nextAvatar && nextAvatar !== row.avatarUrl
        ? { avatarUrl: nextAvatar }
        : {};

    const memberAvatarSample = detail.members
      .map((m) => m.avatarUrl)
      .filter((u): u is string => Boolean(u))
      .slice(0, 4);

    const updated =
      Object.keys(titlePatch).length || Object.keys(avatarPatch).length
        ? await prisma.zaloDeskConversation.update({
            where: { id: row.id },
            data: { ...titlePatch, ...avatarPatch },
          })
        : await prisma.zaloDeskConversation.findUniqueOrThrow({
            where: { id: row.id },
          });

    publishDeskConversationUpsert({
      ...toConversationDto(updated),
      memberAvatarSample:
        memberAvatarSample.length >= 1 ? memberAvatarSample : undefined,
    });
    return;
  }

  const profile = await fetchUserProfile(api, row.threadId);
  if (!profile) return;

  const nextTitle =
    profile.displayName && titleLooksLikeId
      ? profile.displayName.slice(0, 120)
      : undefined;
  const nextAvatar =
    !row.avatarUrl && profile.avatarUrl ? profile.avatarUrl : undefined;
  if (!nextTitle && !nextAvatar) return;

  const updated = await prisma.zaloDeskConversation.update({
    where: { id: row.id },
    data: {
      ...(nextTitle ? { title: nextTitle } : {}),
      ...(nextAvatar ? { avatarUrl: nextAvatar } : {}),
    },
  });
  publishDeskConversationUpsert(toConversationDto(updated));
}

/** Soft backfill threads still missing avatar / usable title (fire-and-forget). */
export function scheduleDeskAvatarBackfill(
  api: API,
  rows: Array<{
    id: string;
    avatarUrl: string | null;
    title?: string;
    threadId?: string;
    threadType?: string;
  }>,
): void {
  const candidates = rows
    .filter(
      (r) =>
        !r.avatarUrl ||
        !r.title?.trim() ||
        (r.threadId != null && r.title === r.threadId) ||
        // Groups without official avatar still need member collage in the list.
        (r.threadType === "GROUP" && !r.avatarUrl),
    )
    .slice(0, PROFILE_BACKFILL_MAX);
  for (const row of candidates) {
    void enrichDeskConversationProfile(api, row.id);
  }
}

const MOBILE_ID_CHUNK = 40;

/**
 * ZDB phone backups store short mobile UIDs/GIDs. Zalo Web APIs expect the
 * noised / long IDs from `getNoisedIds`.
 */
export async function mapMobileIdsToWeb(
  api: API,
  opts: { fids?: string[]; gids?: string[]; signal?: AbortSignal },
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  // getNoisedIds parses ids with Number(). Only short mobile ids are safe;
  // 15+ digit web/noise ids lose precision and come back as a different group.
  const safe = (id: string) => looksLikeMobileId(id);
  const fids = [...new Set((opts.fids ?? []).map(String).filter(safe))];
  const gids = [...new Set((opts.gids ?? []).map(String).filter(safe))];

  for (let i = 0; i < fids.length; i += MOBILE_ID_CHUNK) {
    opts.signal?.throwIfAborted();
    const chunk = fids.slice(i, i + MOBILE_ID_CHUNK);
    try {
      const res = await withSyncTimeout(api.getNoisedIds({ fids: chunk }), 8000);
      chunk.forEach((id, index) => {
        const web = res.fids?.[index] ? String(res.fids[index]) : "";
        if (web) out.set(id, web);
      });
    } catch (err) {
      console.warn("[zalo-desk] mapMobileIdsToWeb fids soft-fail", err);
    }
  }
  for (let i = 0; i < gids.length; i += MOBILE_ID_CHUNK) {
    opts.signal?.throwIfAborted();
    const chunk = gids.slice(i, i + MOBILE_ID_CHUNK);
    try {
      const res = await withSyncTimeout(api.getNoisedIds({ gids: chunk }), 8000);
      chunk.forEach((id, index) => {
        const web = res.gids?.[index] ? String(res.gids[index]) : "";
        if (web) out.set(id, web);
      });
    } catch (err) {
      console.warn("[zalo-desk] mapMobileIdsToWeb gids soft-fail", err);
    }
  }
  return out;
}

/** Phone ZDB short ids are typically 6–14 digits; web GIDs are longer. */
function looksLikeMobileId(id: string): boolean {
  return /^\d{6,14}$/.test(id);
}

async function mergeConversationInto(
  sourceId: string,
  targetId: string,
  accountId: string,
): Promise<void> {
  if (sourceId === targetId) return;
  // Serialize merges against new messages. Only discard a source row when
  // the destination already contains that exact ID in this same account.
  await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string; nickname: string | null; lastMessageAt: Date; lastPreview: string; lastPreviewAuthor: string | null; unreadCount: number; unresolved: boolean }>>`
      SELECT id, nickname, "lastMessageAt", "lastPreview", "lastPreviewAuthor", "unreadCount", unresolved
      FROM "ZaloDeskConversation"
      WHERE "accountId" = ${accountId} AND id IN (${sourceId}, ${targetId})
      ORDER BY id FOR UPDATE`;
    const source = locked.find(row => row.id === sourceId);
    const target = locked.find(row => row.id === targetId);
    if (!source || !target) throw new Error("MERGE_CONVERSATION_MISSING");
    await tx.$executeRaw`
      UPDATE "ZaloDeskMessage" t
      SET "sentByUserId" = s."sentByUserId", "sentByName" = s."sentByName"
      FROM "ZaloDeskMessage" s
      WHERE s."conversationId" = ${sourceId} AND t."conversationId" = ${targetId}
        AND s."zaloMsgId" = t."zaloMsgId" AND s.direction = 'OUT' AND t.direction = 'OUT'
        AND s."sentByUserId" IS NOT NULL AND t."sentByUserId" IS NULL`;
    await tx.$executeRaw`
      DELETE FROM "ZaloDeskMessage" s USING "ZaloDeskMessage" t
      WHERE s."conversationId" = ${sourceId} AND t."conversationId" = ${targetId}
        AND s."zaloMsgId" = t."zaloMsgId"`;
    await tx.zaloDeskMessage.updateMany({
      where: { conversationId: sourceId }, data: { conversationId: targetId },
    });
    const latest = source.unreadCount || target.unreadCount
      ? await tx.zaloDeskMessage.findFirst({
          where: { conversationId: targetId },
          orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
          select: { direction: true },
        })
      : null;
    await tx.zaloDeskConversation.update({
      where: { id: targetId },
      data: {
        nickname: target.nickname ?? source.nickname,
        unresolved: target.unresolved || source.unresolved,
        ...(source.lastMessageAt > target.lastMessageAt
          ? { lastMessageAt: source.lastMessageAt, lastPreview: source.lastPreview, lastPreviewAuthor: source.lastPreviewAuthor }
          : {}),
        unreadCount: latest?.direction === "OUT" ? 0 : target.unreadCount + source.unreadCount,
      },
    });
    await tx.zaloDeskConversation.delete({ where: { id: sourceId } });
  });
  publishDeskConversationRemoved({
    accountId,
    conversationId: sourceId,
    mergedIntoId: targetId,
  });
  const fresh = await prisma.zaloDeskConversation.findUnique({
    where: { id: targetId },
  });
  if (fresh) publishDeskConversationUpsert(toConversationDto(fresh));
}

const collapseInflight = new Set<string>();

function groupTitleKey(title: string, threadId: string): string {
  const key = title.trim().toLowerCase();
  if (!key || key === threadId.trim().toLowerCase() || key.length < 2) return "";
  return key;
}

/**
 * Phone ZDB, directory sync, and a bad Number() remap can store one Zalo group
 * under several thread ids that later share a display name. Keep the live row
 * (newest real preview) and fold the others into it.
 */
export async function collapseDuplicateGroupTitles(
  accountId: string,
): Promise<number> {
  if (collapseInflight.has(accountId)) return 0;
  collapseInflight.add(accountId);
  try {
    const rows = await prisma.zaloDeskConversation.findMany({
      where: { accountId, threadType: ZaloDeskThreadType.GROUP },
      select: {
        id: true,
        threadId: true,
        title: true,
        lastMessageAt: true,
        lastPreview: true,
      },
      orderBy: { lastMessageAt: "desc" },
      take: 500,
    });
    const buckets = new Map<string, typeof rows>();
    for (const row of rows) {
      const key = groupTitleKey(row.title, row.threadId);
      if (!key) continue;
      const list = buckets.get(key) ?? [];
      list.push(row);
      buckets.set(key, list);
    }

    let merged = 0;
    for (const list of buckets.values()) {
      if (list.length < 2) continue;
      const counts = await prisma.zaloDeskMessage.groupBy({
        by: ["conversationId"],
        where: { conversationId: { in: list.map((row) => row.id) } },
        _count: { _all: true },
      });
      const n = new Map(
        counts.map((row) => [row.conversationId, row._count._all] as const),
      );
      const ranked = [...list].sort((a, b) => {
        const aStub =
          !a.lastPreview?.trim() || a.lastMessageAt.getTime() < 86_400_000;
        const bStub =
          !b.lastPreview?.trim() || b.lastMessageAt.getTime() < 86_400_000;
        if (aStub !== bStub) return aStub ? 1 : -1;
        const byTime = b.lastMessageAt.getTime() - a.lastMessageAt.getTime();
        if (byTime !== 0) return byTime;
        return (n.get(b.id) || 0) - (n.get(a.id) || 0);
      });
      const keeper = ranked[0];
      if (!keeper) continue;
      for (const other of ranked.slice(1)) {
        try {
          await mergeConversationInto(other.id, keeper.id, accountId);
          merged += 1;
        } catch (err) {
          console.warn(
            "[zalo-desk] collapse group title soft-fail",
            other.threadId,
            err,
          );
        }
      }
    }
    if (merged > 0) {
      console.info(
        `[zalo-desk] collapsed duplicate groups account=${accountId} merged=${merged}`,
      );
    }
    return merged;
  } finally {
    collapseInflight.delete(accountId);
  }
}

/**
 * After phone ZDB import: remap short mobile thread ids → web ids, then fill
 * display names / avatars so the list does not stay as raw numbers.
 * Also merges duplicate rows left when mobile + web ids coexisted for one group.
 */
export async function repairPhoneSyncProfiles(
  api: API,
  accountId: string,
  signal?: AbortSignal,
): Promise<number> {
  const rows = await prisma.zaloDeskConversation.findMany({
    where: { accountId },
    select: {
      id: true,
      threadId: true,
      threadType: true,
      title: true,
      avatarUrl: true,
    },
    orderBy: { lastMessageAt: "desc" },
    take: 250,
  });

  // Profile enrich only. Id remap is limited to short mobile ids — long ids
  // must not be passed through getNoisedIds (JS Number truncates them).
  const suspects = rows.filter(
    (row) =>
      looksLikeMobileId(row.threadId) ||
      !row.title?.trim() ||
      row.title === row.threadId ||
      !row.avatarUrl,
  );
  const mobileRows = rows.filter((row) => looksLikeMobileId(row.threadId));
  if (suspects.length === 0 && mobileRows.length === 0) {
    await collapseDuplicateGroupTitles(accountId);
    return 0;
  }

  const fids = mobileRows
    .filter((row) => row.threadType === ZaloDeskThreadType.USER)
    .map((row) => row.threadId);
  const gids = mobileRows
    .filter((row) => row.threadType === ZaloDeskThreadType.GROUP)
    .map((row) => row.threadId);
  const idMap = await mapMobileIdsToWeb(api, { fids, gids, signal });

  let repaired = 0;
  const touchedIds: string[] = [];
  const suspectIds = new Set(suspects.map((s) => s.id));
  const alive = new Map(rows.map((row) => [row.id, row]));

  for (const row of [...alive.values()]) {
    signal?.throwIfAborted();
    if (!suspectIds.has(row.id) && !looksLikeMobileId(row.threadId)) {
      continue;
    }
    let conversationId = row.id;
    const webId = idMap.get(row.threadId);
    if (webId && webId !== row.threadId) {
      const existing = await prisma.zaloDeskConversation.findUnique({
        where: {
          accountId_threadId: { accountId, threadId: webId },
        },
        select: { id: true },
      });
      try {
        if (existing && existing.id !== row.id) {
          await mergeConversationInto(row.id, existing.id, accountId);
          alive.delete(row.id);
          conversationId = existing.id;
        } else {
          await prisma.zaloDeskConversation.update({
            where: { id: row.id },
            data: { threadId: webId },
          });
          alive.set(row.id, { ...row, threadId: webId });
        }
        repaired += 1;
      } catch (err) {
        console.warn(
          "[zalo-desk] remap phone thread soft-fail",
          row.threadId,
          webId,
          err,
        );
      }
    }
    touchedIds.push(conversationId);

    try {
      await enrichDeskConversationProfile(api, conversationId);
    } catch (err) {
      console.warn(
        "[zalo-desk] enrich after phone sync soft-fail",
        conversationId,
        err,
      );
    }
  }

  await collapseDuplicateGroupTitles(accountId);

  // Remap short mobile sender ids inside touched threads (group bubbles).
  try {
    const senderRows = await prisma.zaloDeskMessage.findMany({
      where: { conversationId: { in: touchedIds } },
      select: { id: true, fromId: true, fromName: true },
      take: 3_000,
    });
    const mobileSenders = [
      ...new Set(
        senderRows
          .map((row) => row.fromId)
          .filter((id) => looksLikeMobileId(id)),
      ),
    ];
    if (mobileSenders.length > 0) {
      const senderMap = await mapMobileIdsToWeb(api, { fids: mobileSenders, signal });
      const profiles = await fetchMemberProfiles(api, [
        ...new Set([...senderMap.values()]),
      ]);
      const nameById = new Map(
        profiles.map((profile) => [profile.id, profile.displayName] as const),
      );
      for (const row of senderRows) {
        signal?.throwIfAborted();
        const web = senderMap.get(row.fromId);
        if (!web || web === row.fromId) continue;
        const nextName =
          nameById.get(web) ||
          (row.fromName === row.fromId ? web : row.fromName);
        await prisma.zaloDeskMessage
          .update({
            where: { id: row.id },
            data: {
              fromId: web,
              ...(nextName && nextName !== row.fromName
                ? { fromName: nextName.slice(0, 120) }
                : {}),
            },
          })
          .catch(() => undefined);
      }
    }
  } catch (err) {
    console.warn("[zalo-desk] remap phone senders soft-fail", err);
  }

  console.info(
    `[zalo-desk] phone sync profile repair account=${accountId} suspects=${suspects.length} remapped=${repaired}`,
  );
  return suspects.length;
}
