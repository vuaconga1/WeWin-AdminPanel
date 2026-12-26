import "server-only";
import { prisma } from "@/lib/db";
import { canWrite } from "@/lib/page-access";
import { isAdminRole, type SessionUser } from "@/lib/session";
import { WeworkError } from "@/lib/wework/error";
import { normalizeEmail } from "@/lib/wework/constants";

export type SpaceAccess = {
  id: string;
  kind: "department" | "project";
  ownerEmail: string;
  archived: boolean;
  membersSeeAll: boolean;
  allowAssigneeEdit: boolean;
  allowDelete: boolean;
  allowFail: boolean;
  reviewEnabled: boolean;
  reviewByAssigner: boolean;
  reviewerEmails: string[];
  reviewSlaHours: number | null;
  allowPercent: boolean;
  versionToken: string;
  members: { email: string; role: "manager" | "member" }[];
};

export async function requireActor(user: SessionUser) {
  const email = normalizeEmail(user.email || "");
  if (!email) throw new WeworkError("EMAIL_REQUIRED", "Tài khoản cần có email để dùng Quản lý công việc.");
  const staff = await prisma.adminUser.findUnique({
    where: { email },
    select: { active: true, fullName: true, username: true },
  });
  const admin = isAdminRole(user.role);
  if (!admin && !staff?.active) {
    throw new WeworkError("STAFF_REQUIRED", "Tài khoản chưa có trong danh mục nhân sự đang làm việc.");
  }
  return {
    email,
    admin,
    name: staff?.fullName || user.fullName || staff?.username || user.username,
  };
}

export async function requireStaffEmail(email: string, retained?: string) {
  const key = normalizeEmail(email);
  const person = await prisma.adminUser.findUnique({
    where: { email: key },
    select: { active: true },
  });
  if (!person?.active && key !== retained) {
    throw new WeworkError("INVALID_STAFF", `Email không thuộc danh sách nhân sự đang làm việc: ${key}`);
  }
  return key;
}

export async function loadSpace(spaceId: string): Promise<SpaceAccess> {
  const space = await prisma.weworkSpace.findUnique({
    where: { id: spaceId },
    select: {
      id: true,
      kind: true,
      ownerEmail: true,
      archived: true,
      membersSeeAll: true,
      allowAssigneeEdit: true,
      allowDelete: true,
      allowFail: true,
      reviewEnabled: true,
      reviewByAssigner: true,
      reviewerEmails: true,
      reviewSlaHours: true,
      allowPercent: true,
      versionToken: true,
      members: { select: { email: true, role: true } },
    },
  });
  if (!space) throw new WeworkError("NOT_FOUND", "Không tìm thấy phòng ban hoặc dự án.");
  return space;
}

export function isSpaceManager(actor: { email: string; admin: boolean }, space: SpaceAccess) {
  if (actor.admin) return true;
  if (normalizeEmail(space.ownerEmail) === actor.email) return true;
  return space.members.some((m) => m.email === actor.email && m.role === "manager");
}

export function isSpaceMember(actor: { email: string; admin: boolean }, space: SpaceAccess) {
  if (isSpaceManager(actor, space)) return true;
  return space.members.some((m) => m.email === actor.email);
}

export function canSeeAllTasks(actor: { email: string; admin: boolean }, space: SpaceAccess) {
  return isSpaceManager(actor, space) || (space.membersSeeAll && isSpaceMember(actor, space));
}

export async function visibleSpaceIds(actor: { email: string; admin: boolean }) {
  if (actor.admin) {
    const rows = await prisma.weworkSpace.findMany({
      where: { archived: false },
      select: { id: true },
      take: 300,
    });
    return rows.map((r) => r.id);
  }
  const [owned, member] = await Promise.all([
    prisma.weworkSpace.findMany({
      where: { archived: false, ownerEmail: actor.email },
      select: { id: true },
      take: 200,
    }),
    prisma.weworkSpaceMember.findMany({
      where: { email: actor.email, space: { archived: false } },
      select: { spaceId: true },
      take: 200,
    }),
  ]);
  return [...new Set([...owned.map((r) => r.id), ...member.map((r) => r.spaceId)])];
}

export function canAssign(user: SessionUser) {
  return canWrite(user, "wework.spaces", "create") || canWrite(user, "wework.spaces", "update");
}

export function canReviewTask(
  actor: { email: string; admin: boolean },
  space: SpaceAccess,
  task: { assignerEmail: string },
) {
  if (isSpaceManager(actor, space)) return true;
  if (space.reviewByAssigner && normalizeEmail(task.assignerEmail) === actor.email) return true;
  return space.reviewerEmails.map(normalizeEmail).includes(actor.email);
}
