import "server-only";
import { ZALO_OA_CS_WINDOW_MS } from "./consultation";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getValidAccessToken } from "@/lib/zalo/oauth";
import {
  oaData,
  zaloOaGetJson,
  zaloOaPostJson,
  ZaloOaHttpError,
} from "@/lib/zalo/oa-http";
import {
  isOaCsWindowOpen,
} from "@/lib/zalo/store";

const USER_DETAIL = "https://openapi.zalo.me/v3.0/oa/user/detail";
const USER_UPDATE = "https://openapi.zalo.me/v3.0/oa/user/update";
const USER_CUSTOM = "https://openapi.zalo.me/v3.0/oa/user/detail/custominfo";
const QUOTA_URL = "https://openapi.zalo.me/v3.0/oa/quota/message";
const GET_OA = "https://openapi.zalo.me/v2.0/oa/getoa";
const TAG_LIST = "https://openapi.zalo.me/v2.0/oa/tag/gettagsofoa";
const TAG_ADD = "https://openapi.zalo.me/v2.0/oa/tag/tagfollower";
const TAG_REMOVE = "https://openapi.zalo.me/v2.0/oa/tag/rmfollowerfromtag";
const TEMPLATE_ALL = "https://business.openapi.zalo.me/template/all";
const TEMPLATE_INFO = "https://business.openapi.zalo.me/template/info/v2";
const ZNS_QUOTA = "https://business.openapi.zalo.me/message/quota";

export type OaConversationInfo = {
  id: string;
  userId: string;
  customerName: string;
  avatarUrl: string | null;
  userAlias: string | null;
  userExternalId: string | null;
  isFollower: boolean | null;
  sharedName: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  district: string | null;
  userDob: string | null;
  tags: string[];
  notes: string | null;
  lastInboundAt: string | null;
  csWindowOpen: boolean;
  csWindowEndsAt: string | null;
  quota: {
    lastInteraction: string | null;
    promotionDailyRemain: number | null;
    promotionMonthlyRemain: number | null;
  } | null;
  customInfo: Record<string, string> | null;
  customInfoAvailable: boolean;
  oaTags: string[];
  zns: {
    available: boolean;
    dailyQuota: number | null;
    remainingQuota: number | null;
  };
};

function dataParam(data: Record<string, unknown>): string {
  return encodeURIComponent(JSON.stringify(data));
}

async function tokenOrThrow(): Promise<string> {
  const accessToken = await getValidAccessToken();
  if (!accessToken) throw new Error("ZALO_NOT_AUTHORIZED");
  return accessToken;
}

export async function refreshOaConversationProfile(
  conversationId: string,
): Promise<void> {
  const row = await prisma.zaloConversation.findUnique({
    where: { id: conversationId },
    select: { id: true, userId: true, notes: true },
  });
  if (!row) throw new Error("CONVERSATION_NOT_FOUND");
  const accessToken = await tokenOrThrow();
  const json = await zaloOaGetJson(
    `${USER_DETAIL}?data=${dataParam({ user_id: row.userId })}`,
    accessToken,
  );
  const data = oaData<{
    display_name?: string;
    avatar?: string;
    avatars?: { "120"?: string };
    user_alias?: string;
    user_external_id?: string;
    user_is_follower?: boolean;
    is_sensitive?: boolean;
    user_last_interaction_date?: string;
    tags_and_notes_info?: { tag_names?: string[]; notes?: string[] };
    shared_info?: {
      name?: string;
      phone?: string | number;
      address?: string;
      city?: string;
      district?: string;
      user_dob?: string;
    };
  }>(json);

  const notesFromZalo = (data.tags_and_notes_info?.notes || [])
    .map((n) => String(n || "").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 2000);
  const phoneRaw = data.shared_info?.phone;
  const phoneText = phoneRaw == null ? "" : String(phoneRaw).trim();
  const phone =
    !phoneText || phoneText === "0" || phoneText === "84" ? null : phoneText;
  const lastInteractionDate = (data.user_last_interaction_date || "").trim();
  const lastInteraction =
    !lastInteractionDate ||
    lastInteractionDate === "0" ||
    lastInteractionDate.startsWith("01/01/1970")
      ? null
      : lastInteractionDate;

  await prisma.zaloConversation.update({
    where: { id: row.id },
    data: {
      ...(data.display_name?.trim()
        ? { displayName: data.display_name.trim() }
        : {}),
      ...((data.avatars?.["120"] || data.avatar || "").trim()
        ? { avatarUrl: (data.avatars?.["120"] || data.avatar || "").trim() }
        : {}),
      userAlias: (data.user_alias || "").trim() || null,
      userExternalId: (data.user_external_id || "").trim() || null,
      isFollower:
        typeof data.user_is_follower === "boolean" ? data.user_is_follower : null,
      sharedName: (data.shared_info?.name || "").trim() || null,
      phone,
      address: (data.shared_info?.address || "").trim() || null,
      city: (data.shared_info?.city || "").trim() || null,
      district: (data.shared_info?.district || "").trim() || null,
      userDob: (data.shared_info?.user_dob || "").trim() || null,
      tags: data.tags_and_notes_info?.tag_names || [],
      ...(!row.notes && notesFromZalo ? { notes: notesFromZalo } : {}),
      profileJson: {
        isSensitive: Boolean(data.is_sensitive),
        lastInteractionDate: lastInteraction,
        zaloNotes: data.tags_and_notes_info?.notes || [],
      } as Prisma.InputJsonValue,
      profileFetchedAt: new Date(),
    },
  });
}

async function fetchQuota(userId: string, accessToken: string) {
  try {
    const json = await zaloOaPostJson(QUOTA_URL, accessToken, { user_id: userId });
    const data = oaData<{
      last_interaction?: string;
      promotion?: { daily_remain?: number | string; monthly_remain?: number | string };
    }>(json);
    return {
      lastInteraction:
        !data.last_interaction || data.last_interaction === "0"
          ? null
          : data.last_interaction,
      promotionDailyRemain:
        data.promotion?.daily_remain == null
          ? null
          : Number(data.promotion.daily_remain),
      promotionMonthlyRemain:
        data.promotion?.monthly_remain == null
          ? null
          : Number(data.promotion.monthly_remain),
    };
  } catch {
    return null;
  }
}

async function fetchCustomInfo(userId: string, accessToken: string) {
  try {
    const json = await zaloOaGetJson(
      `${USER_CUSTOM}?data=${dataParam({ user_id: userId })}`,
      accessToken,
    );
    const data = oaData<{ custom_info?: Record<string, string> }>(json);
    return {
      available: true,
      customInfo: data.custom_info || {},
    };
  } catch (err) {
    if (err instanceof ZaloOaHttpError) {
      return { available: false, customInfo: null };
    }
    return { available: false, customInfo: null };
  }
}

async function fetchOaTags(accessToken: string): Promise<string[]> {
  try {
    const json = await zaloOaGetJson(TAG_LIST, accessToken);
    return Array.isArray(json.data) ? (json.data as string[]) : [];
  } catch {
    return [];
  }
}

async function fetchZnsQuota(accessToken: string) {
  try {
    const json = await zaloOaGetJson(ZNS_QUOTA, accessToken);
    const data = oaData<{ dailyQuota?: number; remainingQuota?: number }>(json);
    return {
      available: true,
      dailyQuota: data.dailyQuota == null ? null : Number(data.dailyQuota),
      remainingQuota:
        data.remainingQuota == null ? null : Number(data.remainingQuota),
    };
  } catch {
    return { available: false, dailyQuota: null, remainingQuota: null };
  }
}

export async function getOaConversationInfo(
  conversationId: string,
  opts?: { refresh?: boolean },
): Promise<OaConversationInfo> {
  if (opts?.refresh) {
    try {
      await refreshOaConversationProfile(conversationId);
    } catch {
      /* keep stored profile if Official API lacks permission */
    }
  }
  const row = await prisma.zaloConversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      userId: true,
      displayName: true,
      avatarUrl: true,
      userAlias: true,
      userExternalId: true,
      isFollower: true,
      sharedName: true,
      phone: true,
      address: true,
      city: true,
      district: true,
      userDob: true,
      tags: true,
      notes: true,
      lastInboundAt: true,
      profileFetchedAt: true,
      profileJson: true,
    },
  });
  if (!row) throw new Error("CONVERSATION_NOT_FOUND");

  if (!row.lastInboundAt) {
    const inbound = await prisma.zaloMessage.findFirst({
      where: { conversationId: row.id, direction: "inbound" },
      orderBy: [{ sentAt: "desc" }, { id: "desc" }],
      select: { sentAt: true },
    });
    if (inbound) {
      await prisma.zaloConversation.update({
        where: { id: row.id },
        data: { lastInboundAt: inbound.sentAt },
      });
      row.lastInboundAt = inbound.sentAt;
    }
  }

  if (!opts?.refresh && row.profileJson == null) {
    try {
      await refreshOaConversationProfile(conversationId);
      return getOaConversationInfo(conversationId, { refresh: false });
    } catch {
      await prisma.zaloConversation.update({
        where: { id: row.id },
        data: { profileJson: { officialDetail: false } },
      });
    }
  }

  const accessToken = await getValidAccessToken();
  const [quota, custom, oaTags, zns] = accessToken
    ? await Promise.all([
        fetchQuota(row.userId, accessToken),
        fetchCustomInfo(row.userId, accessToken),
        fetchOaTags(accessToken),
        fetchZnsQuota(accessToken),
      ])
    : [null, { available: false, customInfo: null }, [], { available: false, dailyQuota: null, remainingQuota: null }];

  const lastInboundAt = row.lastInboundAt;
  const csWindowOpen = isOaCsWindowOpen(lastInboundAt);
  return {
    id: row.id,
    userId: row.userId,
    customerName: row.displayName,
    avatarUrl: row.avatarUrl,
    userAlias: row.userAlias,
    userExternalId: row.userExternalId,
    isFollower: row.isFollower,
    sharedName: row.sharedName,
    phone: row.phone,
    address: row.address,
    city: row.city,
    district: row.district,
    userDob: row.userDob,
    tags: row.tags,
    notes: row.notes,
    lastInboundAt: lastInboundAt ? lastInboundAt.toISOString() : null,
    csWindowOpen,
    csWindowEndsAt: lastInboundAt
      ? new Date(lastInboundAt.getTime() + ZALO_OA_CS_WINDOW_MS).toISOString()
      : null,
    quota,
    customInfo: custom.customInfo,
    customInfoAvailable: custom.available,
    oaTags,
    zns,
  };
}

export async function updateOaConversationProfile(opts: {
  conversationId: string;
  userAlias?: string;
  phone?: string;
  address?: string;
  sharedName?: string;
  userDob?: string;
  notes?: string;
}): Promise<OaConversationInfo> {
  const row = await prisma.zaloConversation.findUnique({
    where: { id: opts.conversationId },
    select: { id: true, userId: true },
  });
  if (!row) throw new Error("CONVERSATION_NOT_FOUND");
  const accessToken = await tokenOrThrow();

  const shared: Record<string, string> = {};
  if (opts.sharedName != null) shared.name = opts.sharedName.trim();
  if (opts.phone != null) shared.phone = opts.phone.trim();
  if (opts.address != null) shared.address = opts.address.trim();
  if (opts.userDob != null) shared.user_dob = opts.userDob.trim();

  if (Object.keys(shared).length > 0 || opts.userAlias != null) {
    try {
      await zaloOaPostJson(USER_UPDATE, accessToken, {
        user_id: row.userId,
        ...(Object.keys(shared).length ? { shared_info: shared } : {}),
        ...(opts.userAlias != null ? { user_alias: opts.userAlias.trim() } : {}),
      });
    } catch {
      /* still persist local copy if Official update is denied */
    }
  }

  await prisma.zaloConversation.update({
    where: { id: row.id },
    data: {
      ...(opts.userAlias != null ? { userAlias: opts.userAlias.trim() || null } : {}),
      ...(opts.phone != null ? { phone: opts.phone.trim() || null } : {}),
      ...(opts.address != null ? { address: opts.address.trim() || null } : {}),
      ...(opts.sharedName != null
        ? { sharedName: opts.sharedName.trim() || null }
        : {}),
      ...(opts.userDob != null ? { userDob: opts.userDob.trim() || null } : {}),
      ...(opts.notes != null
        ? { notes: opts.notes.trim().slice(0, 2000) || null }
        : {}),
    },
  });
  return getOaConversationInfo(row.id);
}

export async function tagOaFollower(opts: {
  conversationId: string;
  tagName: string;
  remove?: boolean;
}): Promise<OaConversationInfo> {
  const tagName = opts.tagName.trim();
  if (!tagName) throw new Error("TAG_REQUIRED");
  const row = await prisma.zaloConversation.findUnique({
    where: { id: opts.conversationId },
    select: { id: true, userId: true, tags: true },
  });
  if (!row) throw new Error("CONVERSATION_NOT_FOUND");
  const accessToken = await tokenOrThrow();
  await zaloOaPostJson(opts.remove ? TAG_REMOVE : TAG_ADD, accessToken, {
    user_id: row.userId,
    tag_name: tagName,
  });
  const tags = opts.remove
    ? row.tags.filter((t) => t !== tagName)
    : row.tags.includes(tagName)
      ? row.tags
      : [...row.tags, tagName];
  await prisma.zaloConversation.update({
    where: { id: row.id },
    data: { tags },
  });
  return getOaConversationInfo(row.id);
}

export async function getOaAccountInfo(): Promise<Record<string, unknown> | null> {
  const accessToken = await getValidAccessToken();
  if (!accessToken) return null;
  try {
    const json = await zaloOaGetJson(GET_OA, accessToken);
    return oaData<Record<string, unknown>>(json);
  } catch {
    return null;
  }
}

export async function listOaZbsTemplates(): Promise<{
  available: boolean;
  templates: Array<{
    templateId: string;
    templateName: string;
    status: string;
  }>;
}> {
  const accessToken = await getValidAccessToken();
  if (!accessToken) return { available: false, templates: [] };
  try {
    const json = await zaloOaGetJson(
      `${TEMPLATE_ALL}?offset=0&limit=100&status=1`,
      accessToken,
    );
    const rows = Array.isArray(json.data) ? json.data : [];
    return {
      available: true,
      templates: rows.map((row) => {
        const item = row as {
          templateId?: string | number;
          templateName?: string;
          status?: string;
        };
        return {
          templateId: String(item.templateId || ""),
          templateName: String(item.templateName || item.templateId || ""),
          status: String(item.status || ""),
        };
      }).filter((t) => t.templateId),
    };
  } catch {
    return { available: false, templates: [] };
  }
}

export async function getOaZbsTemplateInfo(templateId: string): Promise<{
  templateId: string;
  templateName: string;
  status: string;
  listParams: Array<{ name: string; require: boolean; type: string }>;
  previewUrl: string | null;
} | null> {
  const accessToken = await tokenOrThrow();
  try {
    const json = await zaloOaGetJson(
      `${TEMPLATE_INFO}?template_id=${encodeURIComponent(templateId)}`,
      accessToken,
    );
    const data = oaData<{
      templateId?: string;
      templateName?: string;
      status?: string;
      previewUrl?: string;
      listParams?: Array<{ name?: string; require?: boolean; type?: string }>;
    }>(json);
    return {
      templateId: String(data.templateId || templateId),
      templateName: String(data.templateName || templateId),
      status: String(data.status || ""),
      previewUrl: data.previewUrl || null,
      listParams: (data.listParams || []).map((p) => ({
        name: String(p.name || ""),
        require: Boolean(p.require),
        type: String(p.type || "STRING"),
      })).filter((p) => p.name),
    };
  } catch {
    return null;
  }
}
