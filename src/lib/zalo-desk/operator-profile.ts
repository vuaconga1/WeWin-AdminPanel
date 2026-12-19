import "server-only";
import { prisma } from "@/lib/db";
import {
  DESK_OPERATOR_COLORS,
  defaultDeskOperatorColor,
  type DeskOperatorColor,
  type DeskOperatorProfileDto,
} from "@/lib/zalo-desk/operator-appearance";

const profileSelect = {
  id: true,
  fullName: true,
  username: true,
  zaloDeskNickname: true,
  zaloDeskColor: true,
} as const;

function toProfileDto(row: {
  id: string;
  fullName: string | null;
  username: string;
  zaloDeskNickname: string | null;
  zaloDeskColor: string | null;
}): DeskOperatorProfileDto {
  const defaultName = row.fullName?.trim() || row.username;
  const nickname = row.zaloDeskNickname;
  const color = row.zaloDeskColor && Object.hasOwn(DESK_OPERATOR_COLORS, row.zaloDeskColor)
    ? row.zaloDeskColor as DeskOperatorColor
    : null;
  return {
    operator: { id: row.id, name: nickname || defaultName, color: color ?? defaultDeskOperatorColor(row.id) },
    defaultName,
    nickname,
    color,
  };
}

export async function getDeskOperatorProfile(userId: string) {
  const row = await prisma.adminUser.findUnique({ where: { id: userId }, select: profileSelect });
  return row ? toProfileDto(row) : null;
}

export async function updateDeskOperatorProfile(userId: string, data: {
  nickname: string | null;
  color: DeskOperatorColor | null;
}) {
  const row = await prisma.adminUser.update({
    where: { id: userId },
    data: { zaloDeskNickname: data.nickname, zaloDeskColor: data.color },
    select: profileSelect,
  });
  return toProfileDto(row);
}

export async function loadDeskMessageOperators(rows: ReadonlyArray<{ direction: string; sentByUserId: string | null }>) {
  const ids = [...new Set(rows.flatMap(row => row.direction === "OUT" && row.sentByUserId ? [row.sentByUserId] : []))];
  const users = ids.length ? await prisma.adminUser.findMany({
    where: { id: { in: ids } },
    select: profileSelect,
    take: ids.length,
  }) : [];
  return new Map(users.map(user => [user.id, toProfileDto(user).operator]));
}
