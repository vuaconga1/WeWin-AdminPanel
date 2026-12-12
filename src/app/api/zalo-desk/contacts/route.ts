import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { listAccessibleAccountIds } from "@/lib/zalo-desk/access";
import { NO_STORE, jsonError, requireZaloDeskApi } from "@/lib/zalo-desk/http";
import {
  contactsQuerySchema,
  createContactBodySchema,
} from "@/lib/zalo-desk/schemas";
import { isAdminRole } from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function contactDto(row: {
  id: string;
  zaloUserId: string;
  displayName: string;
  phone: string | null;
  pipelineStage: string;
  tags: string[];
  ownerUserId: string | null;
  primaryAccountId: string | null;
  notes: string | null;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    zaloUserId: row.zaloUserId,
    displayName: row.displayName,
    phone: row.phone,
    pipelineStage: row.pipelineStage,
    tags: row.tags,
    ownerUserId: row.ownerUserId,
    primaryAccountId: row.primaryAccountId,
    notes: row.notes,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function GET(request: Request) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const parsed = contactsQuerySchema.safeParse({
    q: url.searchParams.get("q") || undefined,
    stage: url.searchParams.get("stage") || undefined,
    tag: url.searchParams.get("tag") || undefined,
    take: url.searchParams.get("take") || undefined,
  });
  if (!parsed.success) return jsonError("INVALID_QUERY", 400);

  const access = await listAccessibleAccountIds(auth.user);
  const accountFilter =
    access === "all" || isAdminRole(auth.user.role)
      ? undefined
      : {
          OR: [
            { primaryAccountId: { in: access } },
            { primaryAccountId: null, ownerUserId: auth.user.id },
            { ownerUserId: auth.user.id },
          ],
        };

  const rows = await prisma.zaloDeskContact.findMany({
    where: {
      AND: [
        accountFilter ?? {},
        parsed.data.stage ? { pipelineStage: parsed.data.stage } : {},
        parsed.data.tag ? { tags: { has: parsed.data.tag } } : {},
        parsed.data.q
          ? {
              OR: [
                {
                  displayName: {
                    contains: parsed.data.q,
                    mode: "insensitive",
                  },
                },
                { zaloUserId: { contains: parsed.data.q } },
                { phone: { contains: parsed.data.q } },
              ],
            }
          : {},
      ],
    },
    orderBy: { updatedAt: "desc" },
    take: parsed.data.take,
  });

  return NextResponse.json(
    { ok: true, contacts: rows.map(contactDto) },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const auth = await requireZaloDeskApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("INVALID_JSON", 400);
  }
  const parsed = createContactBodySchema.safeParse(body);
  if (!parsed.success) return jsonError("INVALID_BODY", 400);

  if (parsed.data.primaryAccountId) {
    const access = await listAccessibleAccountIds(auth.user);
    if (
      access !== "all" &&
      !access.includes(parsed.data.primaryAccountId) &&
      !isAdminRole(auth.user.role)
    ) {
      return jsonError("ZALO_DESK_ACCOUNT_FORBIDDEN", 403);
    }
  }

  try {
    const row = await prisma.zaloDeskContact.create({
      data: {
        zaloUserId: parsed.data.zaloUserId,
        displayName: parsed.data.displayName,
        phone: parsed.data.phone ?? null,
        pipelineStage: parsed.data.pipelineStage ?? "NEW",
        tags: parsed.data.tags ?? [],
        ownerUserId: parsed.data.ownerUserId ?? auth.user.id,
        primaryAccountId: parsed.data.primaryAccountId ?? null,
        notes: parsed.data.notes ?? null,
      },
    });
    return NextResponse.json(
      { ok: true, contact: contactDto(row) },
      { status: 201, headers: NO_STORE },
    );
  } catch {
    return jsonError("CONTACT_EXISTS", 409);
  }
}
