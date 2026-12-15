import { NextResponse } from "next/server";
import { splitDeskFileBody } from "@/lib/zalo-desk/message-body";
import { ZaloDeskThreadType } from "@prisma/client";
import { fetchStorePage, normalizeStoreItem } from "@/lib/zalo-desk/media-store";
import { prisma } from "@/lib/db";
import {
  ensureLiveApi,
  loadConversationForDesk,
} from "@/lib/zalo-desk/conversation-live";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { conversationStoreQuerySchema } from "@/lib/zalo-desk/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function formatRelDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dayDiff = Math.round(
    (startToday.getTime() - startMsg.getTime()) / 86_400_000,
  );
  if (dayDiff === 0) return "Hôm nay";
  if (dayDiff === 1) return "Hôm qua";
  return d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
}

export async function GET(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const url = new URL(request.url);
  const parsed = conversationStoreQuerySchema.safeParse({
    mediaType: url.searchParams.get("mediaType") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    lastId: url.searchParams.get("lastId") ?? undefined,
  });
  if (!parsed.success) return jsonError("INVALID_QUERY", 400);

  const loaded = await loadConversationForDesk(auth.user, id);
  if (!loaded.ok) return jsonError(loaded.code, loaded.status);

  const { conversation } = loaded;
  const { mediaType, limit, lastId } = parsed.data;
  const api = await ensureLiveApi(conversation.accountId);

  // Zalo media store is group-only in zca-js; 1-1 falls back to Desk DB.
  if (api && conversation.threadType === ZaloDeskThreadType.GROUP) {
    try {
      const res = await fetchStorePage(api, conversation.threadId, mediaType, limit, lastId);
      if (!res?.items?.length) throw new Error("No cloud items");
      const items = res.items.map(raw => {
        const item = normalizeStoreItem(raw, mediaType);
        const sentAt = item.sentAt?.toISOString() ?? "";
        return {
          id: item.id, title: item.title || (mediaType === "file" ? "Tệp" : item.url),
          url: item.url, thumbUrl: item.thumbUrl || item.url, mediaType: item.mediaType,
          fileSize: item.fileSize, sentAt, sentAtLabel: sentAt ? formatRelDay(sentAt) : "",
        };
      });
      return NextResponse.json(
        {
          ok: true,
          source: "zalo",
          mediaType,
          items,
          hasMore: Boolean(res.has_more),
          lastId: res.last_id ?? null,
          isLimitPermission: Boolean(res.isLimitPermission),
        },
        { headers: NO_STORE },
      );
    } catch (err) {
      if (lastId != null) return jsonError("STORE_PAGE_UNAVAILABLE", 502);
      if (err instanceof Error && err.message !== "No cloud items") console.warn("[zalo-desk] media store unavailable");
    }
  }

  // Desk DB fallback
  if (mediaType === "media") {
    const rows = await prisma.zaloDeskMessage.findMany({
      where: {
        conversationId: id,
        mediaType: { in: ["image", "gif", "video"] },
        mediaUrl: { not: null },
      },
      orderBy: { sentAt: "desc" },
      take: limit,
      select: {
        id: true,
        mediaUrl: true,
        mediaType: true,
        sentAt: true,
      },
    });
    return NextResponse.json(
      {
        ok: true,
        source: "desk",
        mediaType,
        items: rows.map((r) => ({
          id: r.id,
          url: r.mediaUrl,
          thumbUrl: r.mediaUrl,
          title: "",
          mediaType: r.mediaType === "video" ? "video" : "image",
          sentAt: r.sentAt.toISOString(),
          sentAtLabel: formatRelDay(r.sentAt.toISOString()),
          fileSize: null,
        })),
        hasMore: false,
        lastId: null,
        isLimitPermission: false,
      },
      { headers: NO_STORE },
    );
  }

  if (mediaType === "file") {
    const rows = await prisma.zaloDeskMessage.findMany({
      where: {
        conversationId: id,
        OR: [{ mediaType: "file" }, { body: { startsWith: "[File]" } }],
      },
      orderBy: { sentAt: "desc" },
      take: limit,
      select: { id: true, body: true, mediaUrl: true, sentAt: true },
    });
    return NextResponse.json(
      {
        ok: true,
        source: "desk",
        mediaType,
        items: rows.map((r) => ({
          id: r.id,
          url: r.mediaUrl,
          thumbUrl: null,
          title: splitDeskFileBody(r.body).name.slice(0, 160),
          mediaType: "file",
          sentAt: r.sentAt.toISOString(),
          sentAtLabel: formatRelDay(r.sentAt.toISOString()),
          fileSize: null,
        })),
        hasMore: false,
        lastId: null,
        isLimitPermission: false,
      },
      { headers: NO_STORE },
    );
  }

  const linkSource = await prisma.zaloDeskMessage.findMany({
    where: { conversationId: id, body: { contains: "http" } },
    orderBy: { sentAt: "desc" },
    take: 80,
    select: { id: true, body: true, sentAt: true },
  });
  const URL_RE = /https?:\/\/[^\s<>"']+/gi;
  const items: Array<{
    id: string;
    url: string | null;
    thumbUrl: string | null;
    title: string;
    mediaType: string;
    sentAt: string;
    sentAtLabel: string;
    fileSize: null;
  }> = [];
  const seen = new Set<string>();
  for (const row of linkSource) {
    const matches = row.body.match(URL_RE) ?? [];
    for (const raw of matches) {
      const link = raw.replace(/[),.;]+$/g, "");
      if (!link || seen.has(link)) continue;
      seen.add(link);
      let host = link;
      try {
        host = new URL(link).hostname.replace(/^www\./, "");
      } catch {
        /* keep */
      }
      items.push({
        id: `${row.id}:${items.length}`,
        url: link,
        thumbUrl: null,
        title: host,
        mediaType: "link",
        sentAt: row.sentAt.toISOString(),
        sentAtLabel: formatRelDay(row.sentAt.toISOString()),
        fileSize: null,
      });
      if (items.length >= limit) break;
    }
    if (items.length >= limit) break;
  }

  return NextResponse.json(
    {
      ok: true,
      source: "desk",
      mediaType,
      items,
      hasMore: false,
      lastId: null,
      isLimitPermission: false,
    },
    { headers: NO_STORE },
  );
}
