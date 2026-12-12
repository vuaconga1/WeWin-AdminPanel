import { NextResponse } from "next/server";
import { ZaloDeskThreadType } from "@prisma/client";
import { requireLiveConversation } from "@/lib/zalo-desk/conversation-live";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import { fetchGroupDetail } from "@/lib/zalo-desk/profile";
import { conversationMembersQuerySchema } from "@/lib/zalo-desk/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const url = new URL(request.url);
  const parsed = conversationMembersQuerySchema.safeParse({
    page: url.searchParams.get("page") ?? undefined,
    count: url.searchParams.get("count") ?? undefined,
  });
  if (!parsed.success) return jsonError("INVALID_QUERY", 400);

  const live = await requireLiveConversation(auth.user, id);
  if (!live.ok) return jsonError(live.code, live.status);

  if (live.conversation.threadType !== ZaloDeskThreadType.GROUP) {
    return jsonError("GROUP_ONLY", 400);
  }

  const detail = await fetchGroupDetail(
    live.api,
    live.conversation.threadId,
    {
      memberLimit: parsed.data.count,
      memberPage: parsed.data.page,
    },
  );
  if (!detail) return jsonError("GROUP_INFO_FAILED", 502);

  const ownId = detail.ownId;
  const members = detail.members.map((m) => ({
    ...m,
    role:
      detail.creatorId && m.id === detail.creatorId
        ? ("owner" as const)
        : detail.adminIds.includes(m.id)
          ? ("admin" as const)
          : ("member" as const),
    isSelf: ownId != null && m.id === ownId,
  }));

  return NextResponse.json(
    {
      ok: true,
      page: parsed.data.page,
      count: parsed.data.count,
      memberCount: detail.memberCount,
      hasMore: detail.hasMoreMembers,
      creatorId: detail.creatorId,
      adminIds: detail.adminIds,
      ownId,
      members,
    },
    { headers: NO_STORE },
  );
}
