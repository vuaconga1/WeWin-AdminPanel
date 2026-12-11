import { NextResponse } from "next/server";
import type { Server as SocketServer } from "socket.io";
import { requirePanelApi } from "@/lib/api-auth";
import {
  publishConversationUpsert,
  publishMessageNew,
} from "@/lib/zalo/realtime";
import { ZALO_ROOM_PANEL } from "@/lib/zalo/realtime-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

type GlobalZaloIo = typeof globalThis & {
  __wewinZaloIo?: SocketServer | null;
};

function readIo(): SocketServer | null {
  return (globalThis as GlobalZaloIo).__wewinZaloIo ?? null;
}

/**
 * Diagnostic: confirms Socket.IO from `server.mjs` is visible to App Router.
 */
export async function GET() {
  const auth = await requirePanelApi();
  if (auth instanceof NextResponse) return auth;

  const io = readIo();
  let panelSize = 0;
  if (io) {
    try {
      const sockets = await io.in(ZALO_ROOM_PANEL).fetchSockets();
      panelSize = sockets.length;
    } catch {
      panelSize = -1;
    }
  }

  return NextResponse.json(
    {
      ok: true,
      ioAttached: Boolean(io),
      panelRoomClients: panelSize,
      pid: process.pid,
    },
    { headers: NO_STORE },
  );
}

/**
 * Dev-only smoke: emit a fake conversation + message so the open /zalo tab
 * should update without reload. Disabled in production.
 */
export async function POST() {
  const auth = await requirePanelApi();
  if (auth instanceof NextResponse) return auth;

  if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { code: "FORBIDDEN" },
      { status: 403, headers: NO_STORE },
    );
  }

  const io = readIo();
  if (!io) {
    return NextResponse.json(
      { ok: false, code: "IO_NOT_ATTACHED", pid: process.pid },
      { status: 503, headers: NO_STORE },
    );
  }

  const now = new Date().toISOString();
  const conversation = {
    id: "zalo_rt_smoke",
    oaId: "smoke-oa",
    userId: "smoke-user",
    customerName: "Realtime smoke test",
    avatarUrl: null as string | null,
    preview: `Ping lúc ${now}`,
    updatedAt: now,
    unread: 1,
  };
  const message = {
    id: `smoke_${Date.now()}`,
    role: "customer" as const,
    text: conversation.preview,
    at: now,
  };

  publishConversationUpsert(conversation);
  publishMessageNew({
    conversationId: conversation.id,
    message,
    conversation,
  });

  return NextResponse.json(
    { ok: true, emitted: true, conversationId: conversation.id },
    { headers: NO_STORE },
  );
}
