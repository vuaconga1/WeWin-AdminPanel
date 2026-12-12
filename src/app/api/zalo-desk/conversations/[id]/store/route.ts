import { NextResponse } from "next/server";
import { ZaloDeskThreadType } from "@prisma/client";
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

function mapStoreItem(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  item: any,
  mediaType: "media" | "file" | "link",
) {
  const created =
    typeof item.created_time === "number" && item.created_time > 0
      ? new Date(item.created_time).toISOString()
      : new Date().toISOString();
  const url = String(item.src_url || item.thumb_url || "").trim() || null;
  const title = String(item.title || "").trim();
  const id = String(item.id ?? item.global_msg_id ?? `${created}:${title}`);
  const subType = Number(item.sub_type ?? 0);
  const kind =
    mediaType === "media"
      ? subType === 2 || /video/i.test(String(item.type || ""))
        ? "video"
        : "image"
      : mediaType;

  return {
    id,
    url,
    thumbUrl: String(item.thumb_url || item.previewThumb || "").trim() || url,
    title: title || (mediaType === "file" ? "Tệp" : mediaType === "link" ? url || "Link" : ""),
    mediaType: kind,
    sentAt: created,
    sentAtLabel: formatRelDay(created),
    fileSize: typeof item.file_size === "number" ? item.file_size : null,
  };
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
      const res = await api.getConversationMedia({
        groupId: conversation.threadId,
        mediaType,
        limit,
        ...(lastId != null ? { lastId } : {}),
      });
      const items = (res.items ?? []).map((item) =>
        mapStoreItem(item, mediaType),
      );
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
      console.warn("[zalo-desk] getConversationMedia soft-fail", err);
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
          title: r.body.replace(/^\[File\]\s*/i, "").slice(0, 160) || "Tệp",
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
