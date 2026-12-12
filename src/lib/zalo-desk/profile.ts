import "server-only";
import { ZaloDeskThreadType } from "@prisma/client";
import type { API } from "zca-js";
import { prisma } from "@/lib/db";
import { publishDeskConversationUpsert } from "@/lib/zalo-desk/realtime";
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
    const info = await api.getUserInfo(userId);
    return pickProfile(info, userId);
  } catch {
    try {
      const urls = await api.getAvatarUrlProfile(userId);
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
    const info = await api.getGroupInfo(groupId);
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
): Promise<DeskProfile[]> {
  const unique = [
    ...new Set(memberIds.map((id) => String(id || "").trim()).filter(Boolean)),
  ];
  if (unique.length === 0) return [];

  const byId = new Map<string, DeskProfile>();

  for (let i = 0; i < unique.length; i += MEMBER_BATCH) {
    const batch = unique.slice(i, i + MEMBER_BATCH);
    try {
      const res = await api.getGroupMembersInfo(batch);
      for (const [key, p] of Object.entries(res?.profiles ?? {})) {
        const id = String(p?.id || key || "").trim();
        if (!id) continue;
        byId.set(id, {
          id,
          displayName: String(p.displayName || p.zaloName || id).slice(0, 120),
          avatarUrl: String(p.avatar || "").trim() || null,
        });
      }
    } catch {
      try {
        const info = await api.getUserInfo(batch);
        for (const id of batch) {
          const picked = pickProfile(info, id);
          if (!picked) continue;
          byId.set(id, {
            id,
            displayName: (picked.displayName || id).slice(0, 120),
            avatarUrl: picked.avatarUrl,
          });
        }
      } catch {
        /* soft-fail batch */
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
    const g = await api.getGroupInfoV2(groupId, {
      mpage: memberPage,
      mcount: memberLimit,
      avatarSize: 120,
      memberAvatarSize: 120,
    });
    if (g) {
      const currentMems = Array.isArray(g.currentMems) ? g.currentMems : [];
      let members: DeskProfile[] = currentMems
        .map((m) => ({
          id: String(m.id || "").trim(),
          displayName: String(m.dName || m.zaloName || m.id || "").slice(0, 120),
          avatarUrl: String(m.avatar || m.avatar_25 || "").trim() || null,
        }))
        .filter((m) => m.id);

      const memVerRaw = (g as { memVerList?: unknown }).memVerList;
      const memVerIds = (Array.isArray(memVerRaw) ? memVerRaw : [])
        .map((raw) => memVerToUid(String(raw)))
        .filter(Boolean);
      const memberCount =
        typeof g.totalMember === "number" && g.totalMember > 0
          ? g.totalMember
          : memVerIds.length || members.length;

      if (
        memberPage === 1 &&
        members.length < Math.min(memberLimit, memberCount) &&
        memVerIds.length > 0
      ) {
        const need = memVerIds
          .filter((id) => !members.some((m) => m.id === id))
          .slice(0, memberLimit - members.length);
        if (need.length > 0) {
          const extra = await fetchMemberProfiles(api, need);
          members = [...members, ...extra].slice(0, memberLimit);
        }
      }

      const hasMoreMembers =
        Number(g.hasMoreMember) === 1 ||
        memberPage * memberLimit < memberCount;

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
    const info = await api.getGroupInfo(groupId);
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
