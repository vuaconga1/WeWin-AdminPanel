import "server-only";
import { ZaloDeskThreadType, type ZaloDeskConversation } from "@prisma/client";
import type { API } from "zca-js";
import { prisma } from "@/lib/db";
import {
  deskPhoneDigits,
  deskPhoneMatches,
  deskPhoneSearchVariants,
} from "@/lib/zalo-desk/phone-query";
import { withSyncTimeout } from "@/lib/zalo-desk/sync-timeout";

function directorySortAt(): Date {
  return new Date(0);
}

async function rememberPhoneUser(opts: {
  accountId: string;
  threadId: string;
  title: string;
  avatarUrl: string | null;
  phone: string;
}): Promise<void> {
  const title = opts.title.trim().slice(0, 120) || opts.threadId;
  await prisma.zaloDeskConversation.upsert({
    where: {
      accountId_threadId: { accountId: opts.accountId, threadId: opts.threadId },
    },
    create: {
      accountId: opts.accountId,
      threadId: opts.threadId,
      threadType: ZaloDeskThreadType.USER,
      title,
      avatarUrl: opts.avatarUrl,
      lastMessageAt: directorySortAt(),
      lastPreview: "",
      unreadCount: 0,
    },
    update: {},
  });
  await prisma.zaloDeskContact.upsert({
    where: { zaloUserId: opts.threadId },
    create: {
      zaloUserId: opts.threadId,
      displayName: title,
      phone: opts.phone,
      primaryAccountId: opts.accountId,
    },
    update: {
      phone: opts.phone,
      ...(title ? { displayName: title } : {}),
    },
  });
}

export async function findDeskConversationsByPhone(opts: {
  accountId: string;
  query: string;
  api: API | null;
}): Promise<ZaloDeskConversation[]> {
  const digits = deskPhoneDigits(opts.query);
  if (!digits) return [];

  const variants = deskPhoneSearchVariants(digits);
  const contacts = await prisma.zaloDeskContact.findMany({
    where: {
      OR: variants.map((phone) => ({ phone: { contains: phone } })),
    },
    select: { zaloUserId: true, displayName: true, phone: true },
    take: 20,
  });

  const threadIds = new Set(contacts.map((row) => row.zaloUserId).filter(Boolean));

  if (opts.api) {
    try {
      const friends = await withSyncTimeout(opts.api.getAllFriends(), 8000);
      if (Array.isArray(friends)) {
        for (const friend of friends) {
          const threadId = String(friend.userId || "").trim();
          const phone = String(friend.phoneNumber || "").trim();
          if (!threadId || !deskPhoneMatches(phone, digits)) continue;
          threadIds.add(threadId);
          await rememberPhoneUser({
            accountId: opts.accountId,
            threadId,
            title: String(friend.displayName || friend.zaloName || threadId),
            avatarUrl: String(friend.avatar || "").trim() || null,
            phone: phone.replace(/\D/g, "") || digits,
          });
        }
      }
    } catch {
      // Friend phone lookup is best-effort; findUser and saved contacts still apply.
    }

    try {
      const found = await withSyncTimeout(opts.api.findUser(digits), 8000);
      const uid = String(found?.uid || "").trim();
      if (uid) {
        threadIds.add(uid);
        await rememberPhoneUser({
          accountId: opts.accountId,
          threadId: uid,
          title: String(found.display_name || found.zalo_name || uid),
          avatarUrl: String(found.avatar || "").trim() || null,
          phone: digits,
        });
      }
    } catch {
      // Phone lookup is best-effort; local contact and friend matches still apply.
    }
  }

  if (threadIds.size === 0) return [];
  return prisma.zaloDeskConversation.findMany({
    where: {
      accountId: opts.accountId,
      threadType: ZaloDeskThreadType.USER,
      threadId: { in: [...threadIds] },
    },
    take: 20,
  });
}

export async function deskPhonesByThreadId(
  threadIds: string[],
): Promise<Map<string, string>> {
  if (threadIds.length === 0) return new Map();
  const rows = await prisma.zaloDeskContact.findMany({
    where: { zaloUserId: { in: threadIds }, phone: { not: null } },
    select: { zaloUserId: true, phone: true },
    take: threadIds.length,
  });
  const map = new Map<string, string>();
  for (const row of rows) {
    if (row.phone) map.set(row.zaloUserId, row.phone);
  }
  return map;
}
