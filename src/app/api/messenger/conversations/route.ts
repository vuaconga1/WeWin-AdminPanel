import { NextResponse } from "next/server";
import { NO_STORE, jsonError, requireMessengerApi } from "@/lib/messenger/http";
import { messengerConversationsQuerySchema } from "@/lib/messenger/schemas";
import { listMessengerConversations } from "@/lib/messenger/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireMessengerApi();
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const parsed = messengerConversationsQuerySchema.safeParse({
    pageId: url.searchParams.get("pageId") || undefined,
    take: url.searchParams.get("take") || undefined,
  });
  if (!parsed.success) return jsonError("INVALID_INPUT", 400);
  const conversations = await listMessengerConversations(parsed.data.pageId, parsed.data.take);
  return NextResponse.json({ conversations }, { headers: NO_STORE });
}
