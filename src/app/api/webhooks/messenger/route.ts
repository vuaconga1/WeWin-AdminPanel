import { NextResponse } from "next/server";
import { ingestMessengerWebhook } from "@/lib/messenger/store";
import {
  messengerVerifyToken,
  verifyMessengerSignature,
} from "@/lib/messenger/webhook-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expected = messengerVerifyToken();
  if (mode === "subscribe" && expected && token === expected && challenge) {
    return new NextResponse(challenge, { status: 200, headers: NO_STORE });
  }
  return NextResponse.json({ code: "FORBIDDEN" }, { status: 403, headers: NO_STORE });
}

export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > 256_000) {
    return NextResponse.json({ code: "PAYLOAD_TOO_LARGE" }, { status: 413, headers: NO_STORE });
  }
  if (!verifyMessengerSignature(raw, request.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ code: "FORBIDDEN" }, { status: 401, headers: NO_STORE });
  }
  try {
    await ingestMessengerWebhook(JSON.parse(raw) as unknown);
  } catch (error) {
    console.error("[webhooks/messenger]", error instanceof Error ? error.message : "ingest failed");
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
