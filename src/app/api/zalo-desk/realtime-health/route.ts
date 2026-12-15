import { NextResponse } from "next/server";
import { NO_STORE, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { getZaloDeskIo } from "@/lib/zalo-desk/realtime";
import { ZALO_DESK_ROOM_PANEL } from "@/lib/zalo-desk/realtime-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const io = getZaloDeskIo();
  let panelRoomClients = 0;
  if (io) {
    try {
      const sockets = await io.in(ZALO_DESK_ROOM_PANEL).fetchSockets();
      panelRoomClients = sockets.length;
    } catch {
      panelRoomClients = -1;
    }
  }

  const ioAttached = Boolean(io);
  return NextResponse.json(
    {
      ok: true,
      ioAttached,
      panelRoomClients,
      pid: process.pid,
      entrypointHint: "node server.mjs",
      note: ioAttached
        ? "Desk Socket.IO attached"
        : "Desk Socket.IO missing — run node server.mjs; UI uses DB poll backup",
    },
    { headers: NO_STORE },
  );
}
