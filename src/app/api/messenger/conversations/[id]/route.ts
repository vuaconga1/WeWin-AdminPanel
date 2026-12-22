import { NextResponse } from "next/server";
import { NO_STORE, jsonError, requireMessengerApi } from "@/lib/messenger/http";
import { messengerMessagesQuerySchema } from "@/lib/messenger/schemas";
import {
  getMessengerConversation,
  listMessengerMessages,
  markMessengerConversationRead,
} from "@/lib/messenger/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const auth = await requireMessengerApi();
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = messengerMessagesQuerySchema.safeParse({
    take: new URL(request.url).searchParams.get("take") || undefined,
  });
  if (!parsed.success) return jsonError("INVALID_INPUT", 400);
  const conversation = await getMessengerConversation(id);
  if (!conversation) return jsonError("NOT_FOUND", 404);
  const messages = await listMessengerMessages(id, parsed.data.take);
  await markMessengerConversationRead(id);
  return NextResponse.json(
    {
      conversation: {
        id: conversation.id,
        pageId: conversation.pageId,
        psid: conversation.psid,
        displayName: conversation.displayName,
        avatarUrl: conversation.avatarUrl,
        lastMessageAt: conversation.lastMessageAt,
        lastPreview: conversation.lastPreview,
        unreadCount: 0,
      },
      messages,
    },
    { headers: NO_STORE },
  );
}
