import "server-only";
import { compare, hashSync } from "bcryptjs";
import { Prisma, type AdminRole, type PlacementBranch } from "@prisma/client";
import {
  AVATAR_MIME_TYPES,
  MAX_AVATAR_BYTES,
  type CreateAdminUserInput,
  type ListAdminUsersQuery,
  type UpdateAdminUserInput,
} from "@/lib/admin-users/schemas";
import { prisma } from "@/lib/db";
import { sniffImageMime } from "@/lib/image-mime";
import type { SessionUser } from "@/lib/session";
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
  campus: true,
  avatarUpdatedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type LeanAdminUser = {
  id: string;
  email: string;
  username: string;
  fullName: string | null;
  role: AdminRole;
  campus: PlacementBranch | null;
  /** ISO timestamp when an avatar exists; null = initials fallback. */
  avatarUpdatedAt: string | null;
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
  role: AdminRole;
  campus: PlacementBranch | null;
  avatarUpdatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): LeanAdminUser {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    fullName: row.fullName,
    role: row.role,
    campus: row.campus,
    avatarUpdatedAt: row.avatarUpdatedAt
      ? row.avatarUpdatedAt.toISOString()
      : null,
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

async function countOtherManagers(id: string): Promise<number> {
  return prisma.adminUser.count({
    where: { role: "ADMIN", id: { not: id }, NOT: { hiddenPages: { hasSome: ["accounts", "accounts:update"] } } },
  });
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
      orderBy: [{ role: "asc" }, { createdAt: "desc" }, { id: "asc" }],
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
  const passwordHash = hashSync(input.password, 12);
  try {
    const row = await prisma.$transaction(async tx => {
      const account = await tx.adminUser.create({
        data: {
          email: input.email,
          username: input.username,
          fullName: input.fullName,
          role: input.role,
          campus: input.campus,
          passwordHash,
        },
        select: leanUserSelect,
      });
      await ensureActiveHrStaff(account, tx);
      return account;
    });
    return toLean(row);
  } catch (err) {
    mapUniqueConflict(err);
  }
}

export async function updateAdminUser(
  _actor: SessionUser,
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
    const admins = await countOtherManagers(id);
    if (admins === 0) {
      throw new AdminUsersError(
        "LAST_ADMIN",
        "Không thể hạ quyền admin cuối cùng.",
      );
    }
  }

  const passwordHash = input.password !== undefined ? hashSync(input.password, 12) : undefined;
  try {
    const row = await prisma.$transaction(async tx => {
      const account = await tx.adminUser.update({
        where: { id },
        data: {
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.username !== undefined ? { username: input.username } : {}),
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...(input.role !== undefined ? { role: input.role } : {}),
          ...(input.role && input.role !== existing.role ? { grantedPages: [] } : {}),
          ...(input.campus !== undefined ? { campus: input.campus } : {}),
          ...(input.password !== undefined
            ? { passwordHash }
            : {}),
        },
        select: leanUserSelect,
      });
      await syncHrStaffEmailChange({
        previousEmail: existing.email,
        nextEmail: account.email,
        username: account.username,
        fullName: account.fullName,
      }, tx);
      return account;
    });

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

export type OwnAvatarMeta = {
  mimeType: string;
  updatedAt: string;
};

export type OwnAvatarPayload = OwnAvatarMeta & {
  data: Buffer;
};

async function readValidatedAvatarFile(file: File): Promise<{
  data: Buffer;
  mimeType: string;
}> {
  if (!(file instanceof File) || file.size <= 0) {
    throw new AdminUsersError("AVATAR_REQUIRED", "Vui lòng chọn ảnh đại diện.");
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new AdminUsersError(
      "AVATAR_TOO_LARGE",
      "Ảnh đại diện tối đa 1MB.",
    );
  }

  const data = Buffer.from(await file.arrayBuffer());
  if (data.length <= 0) {
    throw new AdminUsersError("AVATAR_REQUIRED", "Vui lòng chọn ảnh đại diện.");
  }
  if (data.length > MAX_AVATAR_BYTES) {
    throw new AdminUsersError(
      "AVATAR_TOO_LARGE",
      "Ảnh đại diện tối đa 1MB.",
    );
  }

  const mimeType = sniffImageMime(data);
  if (
    !mimeType ||
    !(AVATAR_MIME_TYPES as readonly string[]).includes(mimeType)
  ) {
    throw new AdminUsersError(
      "AVATAR_TYPE_INVALID",
      "Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP.",
    );
  }
  return { data, mimeType };
}

async function persistAvatarByUserId(
  userId: string,
  file: File,
): Promise<OwnAvatarMeta> {
  const { data, mimeType } = await readValidatedAvatarFile(file);
  const updatedAt = new Date();
  try {
    await prisma.adminUser.update({
      where: { id: userId },
      data: {
        avatarData: new Uint8Array(data),
        avatarMimeType: mimeType,
        avatarUpdatedAt: updatedAt,
      },
      select: { id: true },
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2025"
    ) {
      throw new AdminUsersError("NOT_FOUND", "Không tìm thấy tài khoản.");
    }
    throw err;
  }
  return { mimeType, updatedAt: updatedAt.toISOString() };
}

async function clearAvatarByUserId(userId: string): Promise<void> {
  try {
    await prisma.adminUser.update({
      where: { id: userId },
      data: {
        avatarData: null,
        avatarMimeType: null,
        avatarUpdatedAt: null,
      },
      select: { id: true },
    });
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

/** Lean meta only — never select avatarData on list/auth paths. */
export async function getUserAvatarMeta(
  userId: string,
): Promise<OwnAvatarMeta | null> {
  const row = await prisma.adminUser.findUnique({
    where: { id: userId },
    select: { avatarMimeType: true, avatarUpdatedAt: true },
  });
  if (!row?.avatarMimeType || !row.avatarUpdatedAt) {
    return null;
  }
  return {
    mimeType: row.avatarMimeType,
    updatedAt: row.avatarUpdatedAt.toISOString(),
  };
}

export async function getUserAvatar(
  userId: string,
): Promise<OwnAvatarPayload | null> {
  const row = await prisma.adminUser.findUnique({
    where: { id: userId },
    select: {
      avatarData: true,
      avatarMimeType: true,
      avatarUpdatedAt: true,
    },
  });
  if (!row?.avatarData || !row.avatarMimeType || !row.avatarUpdatedAt) {
    return null;
  }
  return {
    data: Buffer.from(row.avatarData),
    mimeType: row.avatarMimeType,
    updatedAt: row.avatarUpdatedAt.toISOString(),
  };
}

export async function getOwnAvatarMeta(
  actor: SessionUser,
): Promise<OwnAvatarMeta | null> {
  return getUserAvatarMeta(actor.id);
}

export async function getOwnAvatar(
  actor: SessionUser,
): Promise<OwnAvatarPayload | null> {
  return getUserAvatar(actor.id);
}

/** Validate + persist own profile avatar (magic-byte sniff, bounded size). */
export async function setOwnAvatar(
  actor: SessionUser,
  file: File,
): Promise<OwnAvatarMeta> {
  return persistAvatarByUserId(actor.id, file);
}

export async function clearOwnAvatar(actor: SessionUser): Promise<void> {
  return clearAvatarByUserId(actor.id);
}

/** Admin: set another panel user's avatar. */
export async function setUserAvatar(
  _actor: SessionUser,
  userId: string,
  file: File,
): Promise<OwnAvatarMeta> {
  return persistAvatarByUserId(userId, file);
}

export async function clearUserAvatar(
  _actor: SessionUser,
  userId: string,
): Promise<void> {
  return clearAvatarByUserId(userId);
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
    const admins = await countOtherManagers(id);
    if (admins === 0) {
      throw new AdminUsersError(
        "LAST_ADMIN",
        "Không thể xoá admin cuối cùng.",
      );
    }
  }

  try {
    await prisma.$transaction(async tx => {
      await tx.adminUser.delete({ where: { id } });
      await deactivateHrStaffByEmail(existing.email, tx);
    });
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
