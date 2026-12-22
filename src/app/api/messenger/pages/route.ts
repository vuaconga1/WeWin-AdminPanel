import { NextResponse } from "next/server";
import { NO_STORE, jsonError, requireMessengerApi } from "@/lib/messenger/http";
import { messengerPageCreateSchema } from "@/lib/messenger/schemas";
import { connectMessengerPage, listMessengerPages } from "@/lib/messenger/store";
import { messengerWebhookUrl } from "@/lib/messenger/graph";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireMessengerApi();
  if (!auth.ok) return auth.response;
  const pages = await listMessengerPages();
  return NextResponse.json(
    { pages, webhookUrl: messengerWebhookUrl() },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const auth = await requireMessengerApi("create");
  if (!auth.ok) return auth.response;
  const raw = await request.json().catch(() => null);
  const parsed = messengerPageCreateSchema.safeParse(raw);
  if (!parsed.success) return jsonError("INVALID_INPUT", 400);
  try {
    const page = await connectMessengerPage({
      ...parsed.data,
      createdById: auth.user.id,
    });
    return NextResponse.json({ page }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error("[messenger/pages]", error instanceof Error ? error.message : "connect failed");
    return jsonError("MESSENGER_CONNECT_FAILED", 400);
  }
}
