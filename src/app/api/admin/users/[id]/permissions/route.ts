import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi } from "@/lib/api-auth";
import { savePermissions } from "@/lib/admin-users/page-permissions";
import { disconnectPanelSockets } from "@/lib/disconnect-panel-sockets";

export const runtime = "nodejs";
const schema = z.strictObject({
  selected: z.array(z.string().min(1).max(64)).max(80),
  writes: z.array(z.string().min(1).max(80)).max(120).optional(),
  updatedAt: z.iso.datetime(),
});
const reply = (code: string, status: number) =>
  NextResponse.json({ code }, { status, headers: { "Cache-Control": "private, no-store" } });

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApi("accounts", "update");
  if (!auth.ok) return reply(auth.code, auth.status);
  const id = z.string().regex(/^[\w-]{1,128}$/).safeParse((await params).id);
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success || !id.success) return reply("INVALID_INPUT", 400);
  try {
    const result = await savePermissions(auth.user.id, id.data, body.data.selected, body.data.updatedAt, body.data.writes);
    if (result === "OK") {
      disconnectPanelSockets(id.data);
      return reply(result, 200);
    }
    return reply(result, result === "STALE_VERSION" ? 409 : result === "NOT_FOUND" ? 404 : 400);
  } catch {
    return reply("SERVER_ERROR", 500);
  }
}
