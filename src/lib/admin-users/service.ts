import { compare, hashSync } from "bcryptjs";
import { Prisma } from "@prisma/client";
import type { SessionUser } from "@/lib/session";
import { prisma } from "@/lib/db";
import type {
  CreateAdminUserInput,
  ListAdminUsersQuery,
  UpdateAdminUserInput,
} from "@/lib/admin-users/schemas";
import {
  deactivateHrStaffByEmail,
  ensureActiveHrStaff,
  syncHrStaffEmailChange,
} from "@/lib/workspace/ensure-hr-staff";

const leanUserSelect = {
  id: true,
  email: true,
  username: true,
  fullName: true,
  role: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type LeanAdminUser = {
  id: string;
  email: string;
  username: string;
  fullName: string | null;
  role: "ADMIN" | "OFFICE" | "ACA";
  createdAt: string;
  updatedAt: string;
};

export class AdminUsersError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AdminUsersError";
  }
}

function toLean(row: {
  id: string;
  email: string;
  username: string;
  fullName: string | null;
  role: "ADMIN" | "OFFICE" | "ACA";
  createdAt: Date;
  updatedAt: Date;
}): LeanAdminUser {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    fullName: row.fullName,
    role: row.role,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapUniqueConflict(err: unknown): never {
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  ) {
    const target = Array.isArray(err.meta?.target)
      ? (err.meta?.target as string[]).join(",")
      : String(err.meta?.target || "");
    if (target.includes("email")) {
      throw new AdminUsersError("EMAIL_TAKEN", "Email đã được sử dụng.");
    }
    if (target.includes("username")) {
      throw new AdminUsersError("USERNAME_TAKEN", "Username đã được sử dụng.");
    }
    throw new AdminUsersError("CONFLICT", "Email hoặc username đã tồn tại.");
  }
  throw err;
}

async function countAdmins(): Promise<number> {
  return prisma.adminUser.count({ where: { role: "ADMIN" } });
}

export async function listAdminUsers(query: ListAdminUsersQuery): Promise<{
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  items: LeanAdminUser[];
}> {
  const { page, pageSize, role, q } = query;
  const where: Prisma.AdminUserWhereInput = {
    ...(role === "ALL" ? {} : { role }),
    ...(q
      ? {
          OR: [
            { username: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
            { fullName: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.adminUser.count({ where }),
    prisma.adminUser.findMany({
      where,
      orderBy: [{ role: "asc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: leanUserSelect,
    }),
  ]);

  return {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    items: rows.map(toLean),
  };
}

export async function createAdminUser(
  input: CreateAdminUserInput,
): Promise<LeanAdminUser> {
  try {
    const row = await prisma.adminUser.create({
      data: {
        email: input.email,
        username: input.username,
        fullName: input.fullName,
        role: input.role,
        passwordHash: hashSync(input.password, 12),
      },
      select: leanUserSelect,
    });
    if (row.role === "OFFICE" || row.role === "ACA") {
      await ensureActiveHrStaff(row);
    }
    return toLean(row);
  } catch (err) {
    mapUniqueConflict(err);
  }
}

export async function updateAdminUser(
  actor: SessionUser,
  id: string,
  input: UpdateAdminUserInput,
): Promise<LeanAdminUser> {
  const existing = await prisma.adminUser.findUnique({
    where: { id },
    select: {
      id: true,
      role: true,
      email: true,
      username: true,
      fullName: true,
    },
  });
  if (!existing) {
    throw new AdminUsersError("NOT_FOUND", "Không tìm thấy tài khoản.");
  }

  if (
    input.role &&
    existing.role === "ADMIN" &&
    input.role !== "ADMIN"
  ) {
    const admins = await countAdmins();
    if (admins <= 1) {
      throw new AdminUsersError(
        "LAST_ADMIN",
        "Không thể hạ quyền admin cuối cùng.",
      );
    }
  }

  if (actor.id === id && input.role && input.role !== "ADMIN") {
    const admins = await countAdmins();
    if (admins <= 1) {
      throw new AdminUsersError(
        "LAST_ADMIN",
        "Không thể tự hạ quyền khi bạn là admin cuối cùng.",
      );
    }
  }

  try {
    const row = await prisma.adminUser.update({
      where: { id },
      data: {
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.username !== undefined ? { username: input.username } : {}),
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.password !== undefined
          ? { passwordHash: hashSync(input.password, 12) }
          : {}),
      },
      select: leanUserSelect,
    });

    if (row.role === "OFFICE" || row.role === "ACA") {
      await syncHrStaffEmailChange({
        previousEmail: existing.email,
        nextEmail: row.email,
        username: row.username,
        fullName: row.fullName,
      });
    }

    return toLean(row);
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      throw new AdminUsersError("NOT_FOUND", "Không tìm thấy tài khoản.");
    }
    mapUniqueConflict(err);
  }
}

/** Self-service password change for the signed-in panel user. */
export async function changeOwnPassword(
  actor: SessionUser,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const row = await prisma.adminUser.findUnique({
    where: { id: actor.id },
    select: { id: true, passwordHash: true },
  });
  if (!row) {
    throw new AdminUsersError("NOT_FOUND", "Không tìm thấy tài khoản.");
  }

  const ok = await compare(currentPassword, row.passwordHash);
  if (!ok) {
    throw new AdminUsersError(
      "BAD_CURRENT_PASSWORD",
      "Mật khẩu hiện tại không đúng.",
    );
  }

  if (currentPassword === newPassword) {
    throw new AdminUsersError(
      "SAME_PASSWORD",
      "Mật khẩu mới phải khác mật khẩu hiện tại.",
    );
  }

  await prisma.adminUser.update({
    where: { id: row.id },
    data: { passwordHash: hashSync(newPassword, 12) },
    select: { id: true },
  });
}

export async function deleteAdminUser(
  actor: SessionUser,
  id: string,
): Promise<void> {
  if (actor.id === id) {
    throw new AdminUsersError(
      "CANNOT_DELETE_SELF",
      "Không thể xoá tài khoản đang đăng nhập.",
    );
  }

  const existing = await prisma.adminUser.findUnique({
    where: { id },
    select: { id: true, role: true, email: true },
  });
  if (!existing) {
    throw new AdminUsersError("NOT_FOUND", "Không tìm thấy tài khoản.");
  }

  if (existing.role === "ADMIN") {
    const admins = await countAdmins();
    if (admins <= 1) {
      throw new AdminUsersError(
        "LAST_ADMIN",
        "Không thể xoá admin cuối cùng.",
      );
    }
  }

  try {
    await prisma.adminUser.delete({ where: { id } });
    if (existing.role === "OFFICE" || existing.role === "ACA") {
      await deactivateHrStaffByEmail(existing.email);
    }
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      throw new AdminUsersError("NOT_FOUND", "Không tìm thấy tài khoản.");
    }
    throw err;
  }
}
