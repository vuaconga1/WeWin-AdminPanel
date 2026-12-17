import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePanelApi } from "@/lib/api-auth";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  event: z.enum(["LOGIN", "LOGOUT", "LOGIN_FAILED", "ALL"]).default("ALL"),
  q: z.string().trim().max(128).optional(),
});

export async function GET(request: Request) {
  const auth = await requirePanelApi({ page: "logs" });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const url = new URL(request.url);
  const parsed = querySchema.safeParse(
    Object.fromEntries(url.searchParams.entries()),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { code: "INVALID_INPUT" },
      { status: 400, headers: NO_STORE },
    );
  }

  const { page, pageSize, event, q } = parsed.data;
  const where = {
    ...(event === "ALL" ? {} : { event }),
    ...(q
      ? {
          OR: [
            { username: { contains: q, mode: "insensitive" as const } },
            { email: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  try {
    const [total, items] = await Promise.all([
      prisma.adminAuthEvent.count({ where }),
      prisma.adminAuthEvent.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          event: true,
          username: true,
          email: true,
          ip: true,
          userAgent: true,
          detail: true,
          createdAt: true,
          userId: true,
          user: {
            select: {
              id: true,
              fullName: true,
              role: true,
            },
          },
        },
      }),
    ]);

    return NextResponse.json(
      {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        items: items.map((row) => ({
          id: row.id,
          event: row.event,
          username: row.username,
          email: row.email,
          ip: row.ip,
          userAgent: row.userAgent,
          detail: row.detail,
          createdAt: row.createdAt.toISOString(),
          userId: row.userId,
          fullName: row.user?.fullName ?? null,
          role: row.user?.role ?? null,
        })),
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    console.error("[admin/auth-events]", err);
    return NextResponse.json(
      {
        code: "SERVER_ERROR",
        message: "Không tải được nhật ký (kiểm tra kết nối database).",
      },
      { status: 500, headers: NO_STORE },
    );
  }
}
