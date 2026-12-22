import { NextResponse } from "next/server";
import { NO_STORE, jsonError, requireMessengerApi } from "@/lib/messenger/http";
import { messengerSendSchema } from "@/lib/messenger/schemas";
import { replyMessengerConversation } from "@/lib/messenger/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const auth = await requireMessengerApi("create");
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const parsed = messengerSendSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("INVALID_INPUT", 400);
  try {
    const message = await replyMessengerConversation(id, parsed.data.text);
    if (!message) return jsonError("NOT_FOUND", 404);
    return NextResponse.json({ message }, { headers: NO_STORE });
  } catch (error) {
    console.error("[messenger/reply]", error instanceof Error ? error.message : "send failed");
    return jsonError("MESSENGER_SEND_FAILED", 502);
  }
}
